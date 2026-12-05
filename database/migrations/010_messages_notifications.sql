ALTER TABLE app.users
  ADD COLUMN IF NOT EXISTS messages_read_at timestamptz;

CREATE INDEX IF NOT EXISTS comments_user_created_idx
  ON app.comments(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS comment_likes_comment_created_idx
  ON app.comment_likes(comment_id, created_at DESC);

CREATE OR REPLACE FUNCTION app.unread_message_count()
  RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  me uuid := app.current_actor();
  read_at timestamptz;
  reply_count integer := 0;
  like_count integer := 0;
BEGIN
  IF me IS NULL THEN
    RETURN 0;
  END IF;
  SELECT coalesce(u.messages_read_at, '-infinity'::timestamptz) INTO read_at
  FROM app.users u WHERE u.id = me;
  IF read_at IS NULL THEN
    RETURN 0;
  END IF;
  SELECT count(*)::integer INTO reply_count
  FROM app.comments c
  JOIN app.comments parent ON parent.id = c.parent_id
  JOIN app.stalls s ON s.id = c.stall_id
  JOIN app.floors f ON f.id = s.floor_id
  JOIN app.venues v ON v.id = f.venue_id
  WHERE parent.user_id = me
    AND c.user_id <> me
    AND parent.stall_id = c.stall_id
    AND parent.status = 'approved'
    AND c.status = 'approved'
    AND s.active AND v.published
    AND c.created_at > read_at;

  SELECT count(*)::integer INTO like_count
  FROM app.comment_likes cl
  JOIN app.comments c ON c.id = cl.comment_id
  JOIN app.stalls s ON s.id = c.stall_id
  JOIN app.floors f ON f.id = s.floor_id
  JOIN app.venues v ON v.id = f.venue_id
  WHERE c.user_id = me
    AND cl.user_id <> me
    AND c.status = 'approved'
    AND s.active AND v.published
    AND cl.created_at > read_at;

  RETURN reply_count + like_count;
END $$;

CREATE OR REPLACE FUNCTION app.user_messages(
  before_at timestamptz DEFAULT NULL,
  before_key text DEFAULT NULL,
  row_limit integer DEFAULT 21
)
  RETURNS TABLE(
    id text,
    kind text,
    stall_id text,
    comment_id uuid,
    target_comment_id uuid,
    body text,
    target_excerpt text,
    target_image_id uuid,
    images json,
    nickname text,
    avatar_id uuid,
    avatar_color integer,
    likes integer,
    liked boolean,
    unread boolean,
    created_at timestamptz,
    cursor text
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  me uuid := app.current_actor();
  read_at timestamptz;
BEGIN
  IF me IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(u.messages_read_at, '-infinity'::timestamptz) INTO read_at
  FROM app.users u WHERE u.id = me;
  IF read_at IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    msg.id,
    msg.kind,
    msg.stall_id,
    msg.comment_id,
    msg.target_comment_id,
    msg.body,
    msg.target_excerpt,
    msg.target_image_id,
    msg.images,
    msg.nickname,
    msg.avatar_id,
    msg.avatar_color,
    msg.likes,
    msg.liked,
    msg.unread,
    msg.created_at,
    msg.created_at::text AS cursor
  FROM (
    SELECT
      'reply:' || c.id::text AS id,
      'reply'::text AS kind,
      c.stall_id,
      c.id AS comment_id,
      parent.id AS target_comment_id,
      c.body,
      left(parent.body, 160) AS target_excerpt,
      (
        SELECT pm.id FROM app.media pm
        WHERE pm.comment_id = parent.id AND pm.status = 'approved'
        ORDER BY pm.created_at, pm.id LIMIT 1
      ) AS target_image_id,
      coalesce((
        SELECT json_agg(
          json_build_object('id', cm.id, 'width', cm.width, 'height', cm.height)
          ORDER BY cm.created_at, cm.id
        )
        FROM app.media cm
        WHERE cm.comment_id = c.id AND cm.status = 'approved'
      ), '[]'::json) AS images,
      app.public_nickname(c.user_id) AS nickname,
      app.public_avatar(c.user_id) AS avatar_id,
      app.public_avatar_color(c.user_id) AS avatar_color,
      app.comment_like_count(c.id) AS likes,
      EXISTS(
        SELECT 1 FROM app.comment_likes my_like
        WHERE my_like.user_id = me AND my_like.comment_id = c.id
      ) AS liked,
      (c.created_at > read_at) AS unread,
      c.created_at
    FROM app.comments c
    JOIN app.comments parent ON parent.id = c.parent_id
    JOIN app.stalls s ON s.id = c.stall_id
    JOIN app.floors f ON f.id = s.floor_id
    JOIN app.venues v ON v.id = f.venue_id
    WHERE parent.user_id = me
      AND c.user_id <> me
      AND parent.stall_id = c.stall_id
      AND parent.status = 'approved'
      AND c.status = 'approved'
      AND s.active AND v.published

    UNION ALL

    SELECT
      'like:' || md5(cl.comment_id::text || ':' || cl.user_id::text) AS id,
      'like'::text AS kind,
      c.stall_id,
      c.id AS comment_id,
      c.id AS target_comment_id,
      NULL::text AS body,
      left(c.body, 160) AS target_excerpt,
      (
        SELECT cm.id FROM app.media cm
        WHERE cm.comment_id = c.id AND cm.status = 'approved'
        ORDER BY cm.created_at, cm.id LIMIT 1
      ) AS target_image_id,
      '[]'::json AS images,
      app.public_nickname(cl.user_id) AS nickname,
      app.public_avatar(cl.user_id) AS avatar_id,
      app.public_avatar_color(cl.user_id) AS avatar_color,
      NULL::integer AS likes,
      false AS liked,
      (cl.created_at > read_at) AS unread,
      cl.created_at
    FROM app.comment_likes cl
    JOIN app.comments c ON c.id = cl.comment_id
    JOIN app.stalls s ON s.id = c.stall_id
    JOIN app.floors f ON f.id = s.floor_id
    JOIN app.venues v ON v.id = f.venue_id
    WHERE c.user_id = me
      AND cl.user_id <> me
      AND c.status = 'approved'
      AND s.active AND v.published
  ) msg
  WHERE before_at IS NULL OR (msg.created_at, msg.id) < (before_at, before_key)
  ORDER BY msg.created_at DESC, msg.id DESC
  LIMIT least(greatest(coalesce(row_limit, 21), 1), 50);
END $$;

REVOKE ALL ON FUNCTION app.unread_message_count(), app.user_messages(timestamptz, text, integer) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'foodmap_interaction') THEN
    GRANT SELECT(messages_read_at), UPDATE(messages_read_at) ON app.users TO foodmap_interaction;
    GRANT EXECUTE ON FUNCTION app.unread_message_count(), app.user_messages(timestamptz, text, integer) TO foodmap_interaction;
  END IF;
END $$;
