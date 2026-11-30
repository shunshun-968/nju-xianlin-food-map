CREATE TABLE app.web_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX web_sessions_expiry_idx ON app.web_sessions(expires_at);

CREATE TABLE app.stall_likes (
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  stall_id text NOT NULL REFERENCES app.stalls(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, stall_id)
);
CREATE INDEX stall_likes_stall_idx ON app.stall_likes(stall_id);
CREATE TABLE app.stall_favorites (
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  stall_id text NOT NULL REFERENCES app.stalls(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, stall_id)
);
CREATE TABLE app.upload_usage (
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  uploads integer NOT NULL CHECK (uploads BETWEEN 1 AND 10),
  PRIMARY KEY (user_id, day)
);
ALTER TABLE app.comments ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE app.media ADD COLUMN revision integer NOT NULL DEFAULT 1;
CREATE INDEX comments_feed_idx ON app.comments(stall_id, created_at DESC, id DESC);
CREATE INDEX media_feed_idx ON app.media(stall_id, created_at DESC, id DESC);
CREATE INDEX media_owner_idx ON app.media(owner_id);

CREATE FUNCTION app.current_actor() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog
  AS $$ SELECT nullif(current_setting('foodmap.actor', true), '')::uuid $$;
CREATE FUNCTION app.current_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT current_setting('role', true)='foodmap_interaction'
    AND EXISTS(SELECT 1 FROM app.users WHERE id=app.current_actor() AND role IN ('admin','moderator')) $$;
CREATE FUNCTION app.current_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT current_setting('role', true)='foodmap_interaction'
    AND EXISTS(SELECT 1 FROM app.users WHERE id=app.current_actor() AND role='admin') $$;
CREATE FUNCTION app.public_nickname(actor uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT display_name FROM app.users WHERE id=actor $$;
CREATE FUNCTION app.like_count(window_id text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
  AS $$ SELECT count(*)::integer FROM app.stall_likes WHERE stall_id=window_id $$;

-- The web runtime alone can call these operations. It validates provider tickets first.
CREATE FUNCTION app.start_web_session(auth_provider text, auth_subject text, session_hash text, expiry timestamptz)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(auth_provider || ':' || auth_subject, 0));
  SELECT user_id INTO actor FROM app.auth_identities WHERE provider=auth_provider AND subject=auth_subject;
  IF actor IS NULL THEN
    INSERT INTO app.users(display_name) VALUES ('食光用户') RETURNING id INTO actor;
    INSERT INTO app.auth_identities(provider, subject, user_id) VALUES (auth_provider, auth_subject, actor);
  END IF;
  DELETE FROM app.web_sessions WHERE expires_at <= now();
  INSERT INTO app.web_sessions(token_hash,user_id,expires_at,provider) VALUES (session_hash,actor,expiry,auth_provider);
END $$;
CREATE FUNCTION app.read_web_session(session_hash text)
  RETURNS TABLE(id uuid, display_name text, role text, provider text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT u.id, u.display_name, u.role, s.provider FROM app.web_sessions s JOIN app.users u ON u.id=s.user_id
  WHERE s.token_hash=session_hash AND s.expires_at>now()
$$;
CREATE FUNCTION app.end_web_session(session_hash text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  DELETE FROM app.web_sessions WHERE token_hash=session_hash
$$;

DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['stall_likes','stall_favorites','upload_usage'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY owned ON app.%I USING (user_id=app.current_actor()) WITH CHECK (user_id=app.current_actor())', name);
    EXECUTE format('CREATE TRIGGER maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON app.%I FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write()', name);
  END LOOP;
END $$;
ALTER TABLE app.web_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY own_nickname ON app.users USING (id=app.current_actor()) WITH CHECK (id=app.current_actor());
CREATE POLICY read_comments ON app.comments FOR SELECT USING
  (status='approved' OR user_id=app.current_actor() OR app.current_staff());
CREATE POLICY post_comment ON app.comments FOR INSERT WITH CHECK (user_id=app.current_actor() AND status='pending');
CREATE POLICY edit_comment ON app.comments FOR UPDATE USING (user_id=app.current_actor() OR app.current_staff())
  WITH CHECK (app.current_staff() OR (user_id=app.current_actor() AND status='pending'));
CREATE POLICY delete_comment ON app.comments FOR DELETE USING (user_id=app.current_actor());
CREATE POLICY read_images ON app.media FOR SELECT USING
  (status='approved' OR owner_id=app.current_actor() OR app.current_staff());
CREATE POLICY post_image ON app.media FOR INSERT WITH CHECK (owner_id=app.current_actor() AND status='pending');
CREATE POLICY review_image ON app.media FOR UPDATE USING (app.current_staff()) WITH CHECK (app.current_staff());
CREATE POLICY delete_image ON app.media FOR DELETE USING (owner_id=app.current_actor());
CREATE POLICY read_reports ON app.reports FOR SELECT USING (app.current_staff() OR reporter_id=app.current_actor());
CREATE POLICY create_report ON app.reports FOR INSERT WITH CHECK (reporter_id=app.current_actor() AND status='open');
CREATE POLICY review_report ON app.reports FOR UPDATE USING (app.current_staff()) WITH CHECK (app.current_staff());
CREATE POLICY append_staff_audit ON app.audit_log FOR INSERT WITH CHECK (actor_id=app.current_actor() AND app.current_staff());
CREATE POLICY edit_stall_availability ON app.stalls FOR UPDATE USING (app.current_admin()) WITH CHECK (app.current_admin());
CREATE POLICY select_any_stall ON app.stalls FOR SELECT USING (app.current_admin());
CREATE POLICY edit_stall_profiles ON app.stall_profiles USING (app.current_admin()) WITH CHECK (app.current_admin());
CREATE POLICY edit_stall_dishes ON app.dishes USING (app.current_admin()) WITH CHECK (app.current_admin());
