ALTER TABLE app.comments ALTER COLUMN status SET DEFAULT 'approved';
ALTER TABLE app.media ALTER COLUMN status SET DEFAULT 'approved';
CREATE INDEX media_comment_feed_idx ON app.media(comment_id,created_at,id) WHERE comment_id IS NOT NULL;

DROP POLICY read_comments ON app.comments;
DROP POLICY post_comment ON app.comments;
DROP POLICY edit_comment ON app.comments;
CREATE POLICY read_comments ON app.comments FOR SELECT USING
  (status='approved' OR user_id=app.current_actor());
CREATE POLICY post_comment ON app.comments FOR INSERT WITH CHECK
  (user_id=app.current_actor() AND status='approved');
CREATE POLICY edit_comment ON app.comments FOR UPDATE USING (user_id=app.current_actor())
  WITH CHECK (user_id=app.current_actor() AND status='approved');

DROP POLICY read_images ON app.media;
DROP POLICY post_image ON app.media;
DROP POLICY review_image ON app.media;
CREATE POLICY read_images ON app.media FOR SELECT USING
  (owner_id=app.current_actor() OR (status='approved' AND
    (comment_id IS NULL OR EXISTS(SELECT 1 FROM app.comments c WHERE c.id=comment_id AND c.status='approved'))));
CREATE POLICY post_image ON app.media FOR INSERT WITH CHECK
  (owner_id=app.current_actor() AND status='approved' AND EXISTS(
    SELECT 1 FROM app.comments c WHERE c.id=comment_id AND c.user_id=app.current_actor()
      AND c.status='approved'));

DROP POLICY read_reports ON app.reports;
DROP POLICY create_report ON app.reports;
DROP POLICY review_report ON app.reports;
DROP POLICY append_staff_audit ON app.audit_log;
CREATE POLICY append_admin_audit ON app.audit_log FOR INSERT WITH CHECK
  (actor_id=app.current_actor() AND app.current_admin());
