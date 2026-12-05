ALTER TABLE app.stall_profiles ADD COLUMN tags text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(tags) <= 6 AND array_position(tags,NULL) IS NULL
    AND tags <@ ARRAY['早餐','午餐','晚餐','夜宵','清真','教工可吃']::text[]);

CREATE TABLE app.comment_moderation_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  stall_id text REFERENCES app.stalls(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('rejected','deleted')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE app.comment_moderation_notices ENABLE ROW LEVEL SECURITY;
CREATE INDEX comment_moderation_notices_inbox_idx
  ON app.comment_moderation_notices(recipient_id,created_at DESC,id DESC);
CREATE TRIGGER maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON app.comment_moderation_notices
  FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write();

CREATE FUNCTION app.admin_comments(window_id text, keyword text, state text,
  before_time timestamptz, before_id uuid, page_limit integer, has_photos boolean)
RETURNS TABLE(id uuid, item jsonb, cursor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY
    SELECT c.id,jsonb_build_object(
      'id',c.id,'body',c.body,'status',c.status,'createdAt',c.created_at,
      'parentId',c.parent_id,'rootId',c.root_id,'stallId',c.stall_id,
      'stallName',CASE WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name,'待补充') END,
      'stallAvailable',s.active AND v.published,
      'nickname',app.public_nickname(c.user_id),'avatarId',app.public_avatar(c.user_id),
      'avatarColor',app.public_avatar_color(c.user_id),'likes',app.comment_like_count(c.id),
      'images',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'width',m.width,'height',m.height)
        ORDER BY m.created_at,m.id) FROM app.media m WHERE m.comment_id=c.id),'[]')
    ),c.created_at::text
    FROM app.comments c JOIN app.stalls s ON s.id=c.stall_id
    JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id
    WHERE (window_id IS NULL OR c.stall_id=window_id)
      AND (keyword IS NULL OR strpos(lower(c.body),lower(keyword))>0)
      AND (state IS NULL OR c.status=state)
      AND (NOT has_photos OR EXISTS(SELECT 1 FROM app.media i WHERE i.comment_id=c.id))
      AND (before_time IS NULL OR (c.created_at,c.id)<(before_time,before_id))
    ORDER BY c.created_at DESC,c.id DESC LIMIT least(greatest(page_limit,1),21);
END $$;

CREATE FUNCTION app.admin_set_comment_status(target uuid, state text, reason text, notify_author boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE original app.comments%ROWTYPE;
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  IF state IS NULL OR state NOT IN ('approved','rejected') THEN RAISE invalid_parameter_value; END IF;
  SELECT * INTO original FROM app.comments WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF original.status=state THEN RETURN true; END IF;
  UPDATE app.comments SET status=state,updated_at=now(),revision=revision+1 WHERE id=target;
  INSERT INTO app.audit_log(actor_id,action,target_id,detail)
  VALUES(app.current_actor(),'moderate_comment',target::text,
    jsonb_build_object('previousStatus',original.status,'status',state,'reason',reason,
      'stallId',original.stall_id,'notified',notify_author));
  IF notify_author AND state='rejected' THEN
    INSERT INTO app.comment_moderation_notices(recipient_id,stall_id,action,reason)
    VALUES(original.user_id,original.stall_id,'rejected',reason);
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION app.admin_delete_comment(target uuid, reason text, notify_author boolean) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  branch uuid[] := ARRAY[target];
  descendants uuid[] := branch;
  keys text[];
  original app.comments%ROWTYPE;
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO original FROM app.comments WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Lock each generation before reading the next. Concurrent replies must
  -- acquire a foreign-key lock on their parent before they can commit.
  LOOP
    SELECT array_agg(id) INTO branch FROM (
      SELECT id FROM app.comments
      WHERE (parent_id=ANY(branch) OR root_id=ANY(branch)) AND NOT (id=ANY(descendants))
      ORDER BY id FOR UPDATE
    ) children;
    EXIT WHEN branch IS NULL;
    descendants := descendants || branch;
  END LOOP;
  SELECT coalesce(array_agg(storage_key),ARRAY[]::text[]) INTO keys
  FROM app.media WHERE comment_id=ANY(descendants);
  DELETE FROM app.comments WHERE id=target;
  INSERT INTO app.audit_log(actor_id,action,target_id,detail)
  VALUES(app.current_actor(),'delete_comment',target::text,
    jsonb_build_object('comments',cardinality(descendants),'images',cardinality(keys),'reason',reason,
      'stallId',original.stall_id,'notified',notify_author));
  IF notify_author THEN
    INSERT INTO app.comment_moderation_notices(recipient_id,stall_id,action,reason)
    VALUES(original.user_id,original.stall_id,'deleted',reason);
  END IF;
  RETURN keys;
END $$;

CREATE FUNCTION app.admin_recent_operations() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',a.id,'action',a.action,'createdAt',a.created_at,
      'actor',app.public_nickname(a.actor_id),
      'stallName',coalesce(p.name,s.name),
      'status',a.detail->>'status','reason',a.detail->>'reason') ORDER BY a.created_at DESC,a.id DESC)
    FROM (
      SELECT * FROM app.audit_log
      WHERE action IN ('publish_window','moderate_comment','delete_comment')
      ORDER BY created_at DESC,id DESC LIMIT 25
    ) a
    LEFT JOIN app.comments c ON c.id::text=a.target_id AND a.action<>'publish_window'
    LEFT JOIN app.stalls s ON s.id=CASE WHEN a.action='publish_window' THEN a.target_id
      ELSE coalesce(a.detail->>'stallId',c.stall_id) END
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id
  ),'[]'::jsonb);
END $$;

CREATE FUNCTION app.admin_activity_week() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN (
    WITH days AS (
      SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date + n AS day
      FROM generate_series(-6,0) n
    ), bounds AS (
      SELECT day,day::timestamp AT TIME ZONE 'Asia/Shanghai' AS start_at,
        (day+1)::timestamp AT TIME ZONE 'Asia/Shanghai' AS end_at FROM days
    )
    SELECT jsonb_agg(jsonb_build_object('day',day,
      'users',(SELECT count(*) FROM app.users WHERE created_at>=start_at AND created_at<end_at),
      'comments',(SELECT count(*) FROM app.comments WHERE created_at>=start_at AND created_at<end_at)
    ) ORDER BY day) FROM bounds
  );
END $$;

ALTER FUNCTION app.unread_message_count() RENAME TO unread_interaction_message_count;
ALTER FUNCTION app.user_messages(timestamptz,text,integer) RENAME TO interaction_messages;

CREATE FUNCTION app.unread_message_count() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT app.unread_interaction_message_count() + count(*)::int
  FROM app.comment_moderation_notices n JOIN app.users u ON u.id=n.recipient_id
  WHERE n.recipient_id=app.current_actor()
    AND n.created_at>coalesce(u.messages_read_at,'-infinity'::timestamptz)
$$;

CREATE FUNCTION app.user_messages(before_at timestamptz DEFAULT NULL,
  before_key text DEFAULT NULL, row_limit integer DEFAULT 21)
RETURNS TABLE (id text, kind text, stall_id text, comment_id uuid, target_comment_id uuid,
  body text, target_excerpt text, target_image_id uuid, images json, nickname text,
  avatar_id uuid, avatar_color integer, likes integer, liked boolean, unread boolean,
  created_at timestamptz, cursor text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT * FROM (
    SELECT * FROM app.interaction_messages(before_at,before_key,row_limit)
    UNION ALL
    SELECT 'moderation:'||n.id,'moderation'::text,n.stall_id,NULL::uuid,NULL::uuid,
      CASE n.action WHEN 'rejected' THEN '你的评论已下架。' ELSE '你的评论已删除。' END
        || CASE WHEN n.reason IS NULL THEN '' ELSE '原因：'||n.reason END,
      NULL::text,NULL::uuid,'[]'::json,'食光管理',NULL::uuid,NULL::integer,NULL::integer,false,
      n.created_at>coalesce(u.messages_read_at,'-infinity'::timestamptz),
      n.created_at,n.created_at::text
    FROM app.comment_moderation_notices n JOIN app.users u ON u.id=n.recipient_id
    WHERE n.recipient_id=app.current_actor()
      AND (before_at IS NULL OR (n.created_at,'moderation:'||n.id)<(before_at,before_key))
  ) items ORDER BY items.created_at DESC,items.id DESC
  LIMIT least(greatest(coalesce(row_limit,21),1),50)
$$;

REVOKE ALL ON FUNCTION app.admin_comments(text,text,text,timestamptz,uuid,integer,boolean),
  app.admin_set_comment_status(uuid,text,text,boolean),app.admin_delete_comment(uuid,text,boolean),
  app.admin_recent_operations(),app.admin_activity_week(),
  app.unread_message_count(),app.user_messages(timestamptz,text,integer) FROM PUBLIC;
