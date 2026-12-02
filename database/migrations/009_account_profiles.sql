CREATE SEQUENCE app.user_registration_number_seq AS bigint;
ALTER TABLE app.users ADD COLUMN registration_number bigint;
ALTER SEQUENCE app.user_registration_number_seq OWNED BY app.users.registration_number;

WITH registrations AS (
  SELECT id, row_number() OVER (ORDER BY created_at, id) AS number FROM app.users
)
UPDATE app.users AS u
SET registration_number = r.number,
    display_name = CASE
      WHEN u.display_name = '食光用户' AND EXISTS (
        SELECT 1 FROM app.auth_identities i
        WHERE i.user_id = u.id AND i.provider IN ('nju-cas', 'isolated-mock')
      ) THEN '食光用户' || r.number
      ELSE u.display_name
    END
FROM registrations r WHERE u.id = r.id;

SELECT setval('app.user_registration_number_seq', coalesce(max(registration_number), 0) + 1, false)
FROM app.users;
ALTER TABLE app.users ALTER COLUMN registration_number SET NOT NULL,
  ALTER COLUMN registration_number SET DEFAULT nextval('app.user_registration_number_seq'),
  ADD CONSTRAINT users_registration_number_key UNIQUE (registration_number);

CREATE OR REPLACE FUNCTION app.start_web_session(auth_provider text, auth_subject text, session_hash text, expiry timestamptz)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid;
  number bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(auth_provider || ':' || auth_subject, 0));
  SELECT user_id INTO actor FROM app.auth_identities WHERE provider=auth_provider AND subject=auth_subject;
  IF actor IS NULL THEN
    -- Serialize first registrations only so commit order matches the assigned number.
    PERFORM pg_advisory_xact_lock(781205, 9);
    number := nextval('app.user_registration_number_seq');
    INSERT INTO app.users(display_name, registration_number) VALUES ('食光用户' || number, number) RETURNING id INTO actor;
    INSERT INTO app.auth_identities(provider, subject, user_id) VALUES (auth_provider, auth_subject, actor);
  END IF;
  DELETE FROM app.web_sessions WHERE expires_at <= now();
  INSERT INTO app.web_sessions(token_hash,user_id,expires_at,provider) VALUES (session_hash,actor,expiry,auth_provider);
END $$;

CREATE FUNCTION app.public_avatar_color(actor uuid)
  RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT ((registration_number - 1) % 6)::integer FROM app.users WHERE id = actor
$$;

DROP FUNCTION app.read_web_session(text);
CREATE FUNCTION app.read_web_session(session_hash text)
  RETURNS TABLE(id uuid, display_name text, role text, provider text, avatar_id uuid,
    avatar_color integer, campus_account text, expires_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT u.id, u.display_name, u.role, s.provider, u.avatar_id,
    ((u.registration_number - 1) % 6)::integer, i.subject, s.expires_at
  FROM app.web_sessions s
  JOIN app.users u ON u.id = s.user_id
  LEFT JOIN app.auth_identities i ON i.user_id = u.id AND i.provider = s.provider AND s.provider = 'nju-cas'
  WHERE s.token_hash = session_hash AND s.expires_at > now()
$$;

REVOKE ALL ON FUNCTION app.read_web_session(text), app.public_avatar_color(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'foodmap_interaction') THEN
    GRANT EXECUTE ON FUNCTION app.read_web_session(text), app.public_avatar_color(uuid) TO foodmap_interaction;
  END IF;
END $$;
