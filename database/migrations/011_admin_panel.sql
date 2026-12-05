-- NULL means the legacy cover still supplies the official photo list.
ALTER TABLE app.stall_profiles ADD COLUMN official_images text[]
  CHECK (cardinality(official_images) <= 12 AND array_position(official_images, NULL) IS NULL);

-- The window selector also needs the location of stalls in unpublished venues.
CREATE POLICY admin_venues ON app.venues FOR SELECT USING (app.current_admin());
CREATE POLICY admin_floors ON app.floors FOR SELECT USING (app.current_admin());

CREATE TABLE app.stall_official_uploads (
  id uuid PRIMARY KEY,
  stall_id text NOT NULL REFERENCES app.stalls(id) ON DELETE CASCADE,
  uploaded_by uuid REFERENCES app.users(id) ON DELETE SET NULL
);
CREATE INDEX stall_official_uploads_stall_idx ON app.stall_official_uploads(stall_id);
ALTER TABLE app.stall_official_uploads ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_uploads ON app.stall_official_uploads
  USING (app.current_admin()) WITH CHECK (app.current_admin());
CREATE TRIGGER maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON app.stall_official_uploads
  FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write();

CREATE FUNCTION app.public_official_upload(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.stall_official_uploads u
    JOIN app.stall_profiles p ON p.stall_id=u.stall_id
    JOIN app.stalls s ON s.id=u.stall_id JOIN app.floors f ON f.id=s.floor_id
    JOIN app.venues v ON v.id=f.venue_id
    WHERE u.id=target AND s.active AND v.published
      AND ('official-upload/' || u.id || '.webp')=ANY(p.official_images)
  )
$$;

-- Preserve the ordinary user's visibility rules and prevent editing a rejected
-- comment back to approved. Administrative moderation uses dedicated functions.
ALTER POLICY edit_comment ON app.comments USING (user_id=app.current_actor() AND status<>'rejected');
CREATE INDEX comments_admin_feed_idx ON app.comments(created_at DESC,id DESC);

CREATE FUNCTION app.admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN (
    WITH bounds AS (
      SELECT date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AS midnight
    ), day AS (
      SELECT midnight AT TIME ZONE 'Asia/Shanghai' AS start_at,
        (midnight + interval '1 day') AT TIME ZONE 'Asia/Shanghai' AS end_at FROM bounds
    ), online AS (
      SELECT s.id, CASE WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name,'待补充') END AS name
      FROM app.stalls s JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
      LEFT JOIN app.stall_profiles p ON p.stall_id=s.id WHERE s.active AND v.published
    ), public_comments AS (
      SELECT c.stall_id FROM app.comments c JOIN online s ON s.id=c.stall_id WHERE c.status='approved'
    ), by_comments AS (
      SELECT s.id,s.name,count(*)::int AS count FROM public_comments c JOIN online s ON s.id=c.stall_id
      GROUP BY s.id,s.name ORDER BY count DESC,s.id LIMIT 10
    ), by_likes AS (
      SELECT s.id,s.name,count(*)::int AS count FROM app.stall_likes l JOIN online s ON s.id=l.stall_id
      GROUP BY s.id,s.name ORDER BY count DESC,s.id LIMIT 10
    )
    SELECT jsonb_build_object(
      'totalUsers',(SELECT count(*) FROM app.users),
      'publicComments',(SELECT count(*) FROM public_comments),
      'userImages',(SELECT count(*) FROM app.media WHERE owner_id IS NOT NULL),
      'stallLikes',(SELECT count(*) FROM app.stall_likes),
      'stallFavorites',(SELECT count(*) FROM app.stall_favorites),
      'todayUsers',(SELECT count(*) FROM app.users WHERE created_at>=start_at AND created_at<end_at),
      'todayComments',(SELECT count(*) FROM app.comments WHERE created_at>=start_at AND created_at<end_at),
      'todayImages',(SELECT count(*) FROM app.media WHERE owner_id IS NOT NULL AND created_at>=start_at AND created_at<end_at),
      'byComments',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.count DESC,r.id) FROM by_comments r),'[]'),
      'byLikes',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.count DESC,r.id) FROM by_likes r),'[]')
    ) FROM day
  );
END $$;

CREATE FUNCTION app.admin_comments(window_id text, keyword text, state text,
  before_time timestamptz, before_id uuid, page_limit integer)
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
      AND (before_time IS NULL OR (c.created_at,c.id)<(before_time,before_id))
    ORDER BY c.created_at DESC,c.id DESC LIMIT least(greatest(page_limit,1),21);
END $$;

CREATE FUNCTION app.admin_comment_image(target uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN (SELECT storage_key FROM app.media WHERE id=target AND comment_id IS NOT NULL);
END $$;

CREATE FUNCTION app.admin_set_comment_status(target uuid, state text, reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text;
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  IF state IS NULL OR state NOT IN ('approved','rejected') THEN RAISE invalid_parameter_value; END IF;
  SELECT status INTO previous FROM app.comments WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF previous=state THEN RETURN true; END IF;
  UPDATE app.comments SET status=state,updated_at=now(),revision=revision+1 WHERE id=target;
  INSERT INTO app.audit_log(actor_id,action,target_id,detail)
  VALUES(app.current_actor(),'moderate_comment',target::text,
    jsonb_build_object('previousStatus',previous,'status',state,'reason',reason));
  RETURN true;
END $$;

CREATE FUNCTION app.admin_delete_comment(target uuid) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  branch uuid[] := ARRAY[target];
  descendants uuid[] := branch;
  keys text[];
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  PERFORM id FROM app.comments WHERE id=target FOR UPDATE;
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
    jsonb_build_object('comments',cardinality(descendants),'images',cardinality(keys)));
  RETURN keys;
END $$;

REVOKE ALL ON FUNCTION app.public_official_upload(uuid),app.admin_overview(),
  app.admin_comments(text,text,text,timestamptz,uuid,integer),
  app.admin_comment_image(uuid),app.admin_set_comment_status(uuid,text,text),app.admin_delete_comment(uuid) FROM PUBLIC;
