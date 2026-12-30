ALTER TABLE app.feedback
  ADD COLUMN venue_id text REFERENCES app.venues(id) ON DELETE SET NULL,
  ADD COLUMN stall_id text REFERENCES app.stalls(id) ON DELETE SET NULL,
  ADD COLUMN venue_name text,
  ADD COLUMN stall_name text,
  ADD COLUMN submission_id uuid,
  ADD COLUMN submission_fingerprint text,
  ADD UNIQUE (user_id,submission_id),
  ADD CHECK ((submission_id IS NULL) = (submission_fingerprint IS NULL));

-- Retry lookup is limited to the current actor's submission metadata.
CREATE FUNCTION app.find_feedback_submission(submission uuid)
  RETURNS TABLE(id uuid, fingerprint text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT f.id,f.submission_fingerprint FROM app.feedback f
  WHERE f.user_id=app.current_actor() AND f.submission_id=submission
$$;
REVOKE ALL ON FUNCTION app.find_feedback_submission(uuid) FROM PUBLIC;
