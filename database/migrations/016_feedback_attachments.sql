ALTER TABLE app.feedback ADD UNIQUE (id,user_id);

CREATE TABLE app.feedback_attachments (
  id uuid PRIMARY KEY,
  feedback_id uuid NOT NULL,
  user_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 3),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  contents bytea NOT NULL CHECK (octet_length(contents) BETWEEN 1 AND 8388608),
  bytes integer GENERATED ALWAYS AS (octet_length(contents)) STORED,
  UNIQUE (feedback_id,position),
  FOREIGN KEY (feedback_id,user_id) REFERENCES app.feedback(id,user_id) ON DELETE CASCADE
);

ALTER TABLE app.feedback_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.feedback_attachments FROM PUBLIC;
CREATE POLICY submit_feedback_attachment ON app.feedback_attachments FOR INSERT
  WITH CHECK (user_id = app.current_actor());
CREATE POLICY read_feedback_attachment ON app.feedback_attachments FOR SELECT USING (app.current_admin());

CREATE TRIGGER maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON app.feedback_attachments
  FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write();
