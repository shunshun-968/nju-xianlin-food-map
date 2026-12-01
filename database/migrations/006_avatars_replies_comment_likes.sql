-- 005: User avatars, multi-level comment replies, and comment likes

ALTER TABLE app.users
  ADD COLUMN IF NOT EXISTS avatar_id uuid,
  ADD COLUMN IF NOT EXISTS avatar_key text;

CREATE UNIQUE INDEX IF NOT EXISTS users_avatar_id_idx
  ON app.users(avatar_id) WHERE avatar_id IS NOT NULL;

ALTER TABLE app.comments
  ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES app.comments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS root_id uuid REFERENCES app.comments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reply_to_user_id uuid REFERENCES app.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS comments_root_idx
  ON app.comments(root_id, created_at ASC, id ASC) WHERE root_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS comments_parent_idx
  ON app.comments(parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS app.comment_likes (
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  comment_id uuid NOT NULL REFERENCES app.comments(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, comment_id)
);

CREATE INDEX IF NOT EXISTS comment_likes_comment_idx
  ON app.comment_likes(comment_id);

ALTER TABLE app.comment_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS owned ON app.comment_likes;
CREATE POLICY owned ON app.comment_likes
  USING (user_id = app.current_actor())
  WITH CHECK (user_id = app.current_actor());

DROP TRIGGER IF EXISTS maintenance_guard ON app.comment_likes;
CREATE TRIGGER maintenance_guard
  BEFORE INSERT OR UPDATE OR DELETE ON app.comment_likes
  FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write();

CREATE OR REPLACE FUNCTION app.public_avatar(actor uuid)
  RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT avatar_id FROM app.users WHERE id = actor $$;

CREATE OR REPLACE FUNCTION app.public_avatar_key(target uuid)
  RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT avatar_key FROM app.users WHERE avatar_id = target $$;

CREATE OR REPLACE FUNCTION app.comment_like_count(target uuid)
  RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT count(*)::integer FROM app.comment_likes WHERE comment_id = target $$;

CREATE OR REPLACE FUNCTION app.user_received_likes(actor uuid)
  RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT count(*)::integer
        FROM app.comment_likes cl
        JOIN app.comments c ON c.id = cl.comment_id
        WHERE c.user_id = actor $$;

DROP FUNCTION IF EXISTS app.read_web_session(text);
CREATE FUNCTION app.read_web_session(session_hash text)
  RETURNS TABLE(id uuid, display_name text, role text, provider text, avatar_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT u.id, u.display_name, u.role, s.provider, u.avatar_id
  FROM app.web_sessions s
  JOIN app.users u ON u.id = s.user_id
  WHERE s.token_hash = session_hash AND s.expires_at > now()
$$;
