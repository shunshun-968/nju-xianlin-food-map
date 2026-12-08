CREATE TABLE app.user_activity_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN (
    'register', 'login', 'logout',
    'comment', 'reply', 'edit_comment', 'delete_comment',
    'like_comment', 'unlike_comment',
    'like_stall', 'unlike_stall',
    'favorite_stall', 'unfavorite_stall',
    'update_nickname', 'update_avatar', 'reset_avatar'
  )),
  stall_id text REFERENCES app.stalls(id) ON DELETE SET NULL,
  target_id text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX user_activity_log_feed_idx
  ON app.user_activity_log(created_at DESC, id DESC);
CREATE INDEX user_activity_log_action_idx
  ON app.user_activity_log(action, created_at DESC, id DESC);
CREATE INDEX user_activity_log_user_idx
  ON app.user_activity_log(user_id, created_at DESC, id DESC);

ALTER TABLE app.user_activity_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.user_activity_log FROM PUBLIC;

-- Backfill existing historical registrations, comments, replies, comment likes and stall favorites.
INSERT INTO app.user_activity_log(user_id, action, detail, created_at)
SELECT u.id, 'register',
  coalesce((
    SELECT jsonb_build_object('provider', i.provider)
    FROM app.auth_identities i WHERE i.user_id = u.id
    ORDER BY CASE i.provider WHEN 'nju-cas' THEN 0 ELSE 1 END, i.provider LIMIT 1
  ), '{}'::jsonb),
  u.created_at
FROM app.users u;

INSERT INTO app.user_activity_log(user_id, action, stall_id, target_id, detail, created_at)
SELECT c.user_id,
  CASE WHEN c.parent_id IS NULL THEN 'comment' ELSE 'reply' END,
  c.stall_id,
  c.id::text,
  jsonb_build_object('excerpt', left(c.body, 120)),
  c.created_at
FROM app.comments c;

INSERT INTO app.user_activity_log(user_id, action, stall_id, target_id, detail, created_at)
SELECT cl.user_id, 'like_comment', c.stall_id, cl.comment_id::text,
  jsonb_build_object('excerpt', left(c.body, 120)),
  cl.created_at
FROM app.comment_likes cl
JOIN app.comments c ON c.id = cl.comment_id;

INSERT INTO app.user_activity_log(user_id, action, stall_id, target_id, detail, created_at)
SELECT sf.user_id, 'favorite_stall', sf.stall_id, sf.stall_id, '{}'::jsonb, sf.created_at
FROM app.stall_favorites sf;

CREATE FUNCTION app.admin_user_account(target uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN app.current_admin() THEN (
    SELECT i.subject
    FROM app.auth_identities i
    WHERE i.user_id = target
    ORDER BY CASE i.provider WHEN 'nju-cas' THEN 0 ELSE 1 END, i.provider, i.subject
    LIMIT 1
  ) ELSE NULL END
$$;

CREATE FUNCTION app.log_user_activity(
  p_action text,
  p_stall_id text DEFAULT NULL,
  p_target_id text DEFAULT NULL,
  p_detail jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  me uuid := app.current_actor();
BEGIN
  IF me IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO app.user_activity_log(user_id, action, stall_id, target_id, detail)
  VALUES (me, p_action, p_stall_id, p_target_id, coalesce(p_detail, '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION app.start_web_session(auth_provider text, auth_subject text, session_hash text, expiry timestamptz)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid;
  number bigint;
  registered boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(auth_provider || ':' || auth_subject, 0));
  SELECT user_id INTO actor FROM app.auth_identities WHERE provider=auth_provider AND subject=auth_subject;
  IF actor IS NULL THEN
    -- Serialize first registrations only so commit order matches the assigned number.
    PERFORM pg_advisory_xact_lock(781205, 9);
    number := nextval('app.user_registration_number_seq');
    INSERT INTO app.users(display_name, registration_number) VALUES ('食光用户' || number, number) RETURNING id INTO actor;
    INSERT INTO app.auth_identities(provider, subject, user_id) VALUES (auth_provider, auth_subject, actor);
    registered := true;
  END IF;
  DELETE FROM app.web_sessions WHERE expires_at <= now();
  INSERT INTO app.web_sessions(token_hash,user_id,expires_at,provider) VALUES (session_hash,actor,expiry,auth_provider);
  IF registered THEN
    INSERT INTO app.user_activity_log(user_id, action, detail)
    VALUES (actor, 'register', jsonb_build_object('provider', auth_provider));
  END IF;
  INSERT INTO app.user_activity_log(user_id, action, detail)
  VALUES (actor, 'login', jsonb_build_object('provider', auth_provider));
END $$;

CREATE OR REPLACE FUNCTION app.end_web_session(session_hash text)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  ended_user uuid;
  ended_provider text;
BEGIN
  DELETE FROM app.web_sessions WHERE token_hash=session_hash
  RETURNING user_id, provider INTO ended_user, ended_provider;
  IF ended_user IS NOT NULL THEN
    INSERT INTO app.user_activity_log(user_id, action, detail)
    VALUES (ended_user, 'logout', jsonb_build_object('provider', ended_provider));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.admin_comments(window_id text, keyword text, state text,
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
      'nickname',app.public_nickname(c.user_id),
      'authorAccount',app.admin_user_account(c.user_id),
      'avatarId',app.public_avatar(c.user_id),
      'avatarColor',app.public_avatar_color(c.user_id),'likes',app.comment_like_count(c.id),
      'images',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'width',m.width,'height',m.height)
        ORDER BY m.created_at,m.id) FROM app.media m WHERE m.comment_id=c.id),'[]')
    ),c.created_at::text
    FROM app.comments c JOIN app.stalls s ON s.id=c.stall_id
    JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id
    WHERE (window_id IS NULL OR c.stall_id=window_id)
      AND (keyword IS NULL OR (
        strpos(lower(c.body),lower(keyword))>0
        OR strpos(lower(coalesce(app.public_nickname(c.user_id),'')),lower(keyword))>0
        OR strpos(lower(coalesce(app.admin_user_account(c.user_id),'')),lower(keyword))>0
      ))
      AND (state IS NULL OR c.status=state)
      AND (NOT has_photos OR EXISTS(SELECT 1 FROM app.media i WHERE i.comment_id=c.id))
      AND (before_time IS NULL OR (c.created_at,c.id)<(before_time,before_id))
    ORDER BY c.created_at DESC,c.id DESC LIMIT least(greatest(page_limit,1),21);
END $$;

CREATE FUNCTION app.admin_comment_by_id(target uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN (
    SELECT jsonb_build_object(
      'id',c.id,'body',c.body,'status',c.status,'createdAt',c.created_at,
      'parentId',c.parent_id,'rootId',c.root_id,'stallId',c.stall_id,
      'stallName',CASE WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name,'待补充') END,
      'stallAvailable',s.active AND v.published,
      'nickname',app.public_nickname(c.user_id),
      'authorAccount',app.admin_user_account(c.user_id),
      'avatarId',app.public_avatar(c.user_id),
      'avatarColor',app.public_avatar_color(c.user_id),'likes',app.comment_like_count(c.id),
      'images',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'width',m.width,'height',m.height)
        ORDER BY m.created_at,m.id) FROM app.media m WHERE m.comment_id=c.id),'[]')
    )
    FROM app.comments c JOIN app.stalls s ON s.id=c.stall_id
    JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id
    WHERE c.id=target
  );
END $$;

CREATE FUNCTION app.admin_users(
  keyword text,
  before_time timestamptz,
  before_reg bigint,
  page_limit integer
)
RETURNS TABLE(id bigint, item jsonb, cursor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY
    SELECT
      u.registration_number AS id,
      jsonb_build_object(
        'registrationNumber', u.registration_number,
        'username', ident.subject,
        'provider', ident.provider,
        'nickname', u.display_name,
        'role', u.role,
        'avatarId', u.avatar_id,
        'avatarColor', ((u.registration_number - 1) % 6)::integer,
        'createdAt', u.created_at,
        'comments', (SELECT count(*)::int FROM app.comments c WHERE c.user_id = u.id),
        'favorites', (SELECT count(*)::int FROM app.stall_favorites sf WHERE sf.user_id = u.id),
        'receivedLikes', app.user_received_likes(u.id),
        'lastActiveAt', (SELECT max(a.created_at) FROM app.user_activity_log a WHERE a.user_id = u.id)
      ),
      u.created_at::text
    FROM app.users u
    LEFT JOIN LATERAL (
      SELECT i.subject, i.provider
      FROM app.auth_identities i
      WHERE i.user_id = u.id
      ORDER BY CASE i.provider WHEN 'nju-cas' THEN 0 ELSE 1 END, i.provider, i.subject
      LIMIT 1
    ) ident ON true
    WHERE (
      keyword IS NULL OR (
        strpos(lower(u.display_name), lower(keyword)) > 0
        OR strpos(lower(coalesce(ident.subject, '')), lower(keyword)) > 0
        OR u.registration_number::text = ltrim(keyword, '#')
      )
    )
      AND (before_time IS NULL OR (u.created_at, u.registration_number) < (before_time, before_reg))
    ORDER BY u.created_at DESC, u.registration_number DESC
    LIMIT least(greatest(page_limit, 1), 21);
END $$;

CREATE FUNCTION app.admin_user_activities(
  action_filter text,
  keyword text,
  account_filter text,
  before_time timestamptz,
  before_id bigint,
  page_limit integer
)
RETURNS TABLE(id bigint, item jsonb, cursor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT app.current_admin() THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY
    SELECT
      a.id,
      jsonb_build_object(
        'id', a.id,
        'createdAt', a.created_at,
        'username', ident.subject,
        'provider', ident.provider,
        'nickname', u.display_name,
        'avatarId', u.avatar_id,
        'avatarColor', ((u.registration_number - 1) % 6)::integer,
        'role', u.role,
        'action', a.action,
        'stallId', a.stall_id,
        'stallName', CASE WHEN s.id IS NULL THEN NULL WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name, '待补充') END,
        'stallAvailable', coalesce(s.active AND v.published, false),
        'targetId', a.target_id,
        'detail', a.detail
      ),
      a.created_at::text
    FROM app.user_activity_log a
    JOIN app.users u ON u.id = a.user_id
    LEFT JOIN LATERAL (
      SELECT i.subject, i.provider
      FROM app.auth_identities i
      WHERE i.user_id = u.id
      ORDER BY CASE i.provider WHEN 'nju-cas' THEN 0 ELSE 1 END, i.provider, i.subject
      LIMIT 1
    ) ident ON true
    LEFT JOIN app.stalls s ON s.id = a.stall_id
    LEFT JOIN app.floors f ON f.id = s.floor_id
    LEFT JOIN app.venues v ON v.id = f.venue_id
    LEFT JOIN app.stall_profiles p ON p.stall_id = s.id
    WHERE (action_filter IS NULL OR a.action = action_filter)
      AND (account_filter IS NULL OR ident.subject = account_filter)
      AND (
        keyword IS NULL OR (
          strpos(lower(u.display_name), lower(keyword)) > 0
          OR strpos(lower(coalesce(ident.subject, '')), lower(keyword)) > 0
          OR strpos(lower(coalesce(p.name, s.name, '')), lower(keyword)) > 0
          OR strpos(lower(coalesce(a.detail->>'excerpt', '')), lower(keyword)) > 0
          OR strpos(lower(coalesce(a.detail->>'nickname', '')), lower(keyword)) > 0
        )
      )
      AND (before_time IS NULL OR (a.created_at, a.id) < (before_time, before_id))
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT least(greatest(page_limit, 1), 21);
END $$;

REVOKE ALL ON FUNCTION app.admin_user_account(uuid),
  app.log_user_activity(text, text, text, jsonb),
  app.admin_comment_by_id(uuid),
  app.admin_users(text, timestamptz, bigint, integer),
  app.admin_user_activities(text, text, text, timestamptz, bigint, integer) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'foodmap_interaction') THEN
    GRANT EXECUTE ON FUNCTION app.admin_user_account(uuid),
      app.log_user_activity(text, text, text, jsonb),
      app.admin_comment_by_id(uuid),
      app.admin_users(text, timestamptz, bigint, integer),
      app.admin_user_activities(text, text, text, timestamptz, bigint, integer)
      TO foodmap_interaction;
  END IF;
END $$;
