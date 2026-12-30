CREATE TABLE app.feedback (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('dining','experience','other')),
  location text NOT NULL DEFAULT '' CHECK (length(location) <= 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  CHECK ((status = 'processed') = (processed_at IS NOT NULL))
);
CREATE INDEX feedback_status_created_idx ON app.feedback(status,created_at DESC,id DESC);

ALTER TABLE app.feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.feedback FROM PUBLIC;
CREATE POLICY submit_feedback ON app.feedback FOR INSERT
  WITH CHECK (user_id = app.current_actor() AND status = 'pending');
CREATE POLICY read_feedback ON app.feedback FOR SELECT USING (app.current_admin());
CREATE POLICY process_feedback ON app.feedback FOR UPDATE
  USING (app.current_admin()) WITH CHECK (app.current_admin() AND status = 'processed');

CREATE TRIGGER maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON app.feedback
  FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write();
