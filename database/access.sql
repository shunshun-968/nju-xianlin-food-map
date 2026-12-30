-- Run as deployment owner after migrations/restores. This group role never bypasses RLS.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='foodmap_reader') THEN CREATE ROLE foodmap_reader NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA app TO foodmap_reader;
GRANT SELECT ON app.venues,app.floors,app.stalls,app.dishes,app.settings TO foodmap_reader;
DO $$ BEGIN
  IF to_regclass('app.stall_profiles') IS NOT NULL THEN
    GRANT SELECT ON app.stall_profiles TO foodmap_reader;
  END IF;
  IF to_regclass('app.web_sessions') IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='foodmap_interaction') THEN
      CREATE ROLE foodmap_interaction NOLOGIN;
    END IF;
    GRANT USAGE ON SCHEMA app TO foodmap_interaction;
    GRANT SELECT ON app.settings,app.venues,app.floors,app.stalls,app.stall_profiles,app.dishes TO foodmap_interaction;
    GRANT UPDATE(active) ON app.stalls TO foodmap_interaction;
    GRANT INSERT,UPDATE ON app.stall_profiles TO foodmap_interaction;
    GRANT INSERT,UPDATE,DELETE ON app.dishes TO foodmap_interaction;
    GRANT SELECT(id,display_name),UPDATE(display_name) ON app.users TO foodmap_interaction;
    IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='app' AND table_name='users' AND column_name='avatar_id') THEN
      GRANT SELECT(avatar_id,avatar_key),UPDATE(avatar_id,avatar_key) ON app.users TO foodmap_interaction;
    END IF;
    IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='app' AND table_name='users' AND column_name='messages_read_at') THEN
      GRANT SELECT(messages_read_at),UPDATE(messages_read_at) ON app.users TO foodmap_interaction;
    END IF;
    GRANT SELECT,INSERT,UPDATE,DELETE ON app.comments,app.stall_likes,app.stall_favorites,app.upload_usage TO foodmap_interaction;
    IF to_regclass('app.comment_likes') IS NOT NULL THEN
      GRANT SELECT,INSERT,DELETE ON app.comment_likes TO foodmap_interaction;
    END IF;
    IF to_regclass('app.feedback') IS NOT NULL THEN
      GRANT SELECT,INSERT(id,user_id,category,location,body),UPDATE(status,processed_at)
        ON app.feedback TO foodmap_interaction;
    END IF;
    IF to_regclass('app.feedback_attachments') IS NOT NULL THEN
      GRANT SELECT,INSERT(id,feedback_id,user_id,position,name,content_type,contents)
        ON app.feedback_attachments TO foodmap_interaction;
    END IF;
    IF to_regprocedure('app.find_feedback_submission(uuid)') IS NOT NULL THEN
      GRANT INSERT(venue_id,stall_id,venue_name,stall_name,submission_id,submission_fingerprint)
        ON app.feedback TO foodmap_interaction;
      GRANT EXECUTE ON FUNCTION app.find_feedback_submission(uuid) TO foodmap_interaction;
    END IF;
    IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='app' AND table_name='feedback' AND column_name='source') THEN
      GRANT INSERT(source) ON app.feedback TO foodmap_interaction;
    END IF;
    GRANT SELECT,INSERT,DELETE ON app.media TO foodmap_interaction;
    REVOKE UPDATE ON app.media FROM foodmap_interaction;
    REVOKE ALL ON app.reports FROM foodmap_interaction;
    REVOKE UPDATE(status) ON app.reports FROM foodmap_interaction;
    GRANT INSERT ON app.audit_log TO foodmap_interaction;
    GRANT USAGE ON SEQUENCE app.audit_log_id_seq TO foodmap_interaction;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
    REVOKE EXECUTE ON FUNCTION app.current_staff() FROM foodmap_interaction;
    GRANT EXECUTE ON FUNCTION app.current_actor(),app.current_admin() TO foodmap_reader,foodmap_interaction;
    GRANT EXECUTE ON FUNCTION app.public_nickname(uuid),app.like_count(text),
      app.start_web_session(text,text,text,timestamptz),app.read_web_session(text),app.end_web_session(text)
      TO foodmap_interaction;
    IF to_regprocedure('app.public_avatar(uuid)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION app.public_avatar(uuid),app.public_avatar_key(uuid),
        app.comment_like_count(uuid),app.user_received_likes(uuid)
        TO foodmap_interaction;
    END IF;
    IF to_regprocedure('app.public_avatar_color(uuid)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION app.public_avatar_color(uuid) TO foodmap_interaction;
    END IF;
    IF to_regprocedure('app.unread_message_count()') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION app.unread_message_count(),app.user_messages(timestamptz,text,integer) TO foodmap_interaction;
    END IF;
    IF to_regclass('app.stall_official_uploads') IS NOT NULL THEN
      GRANT SELECT,INSERT,DELETE ON app.stall_official_uploads TO foodmap_interaction;
      GRANT EXECUTE ON FUNCTION app.public_official_upload(uuid),app.admin_overview(),
        app.admin_comments(text,text,text,timestamptz,uuid,integer),
        app.admin_comment_image(uuid),app.admin_set_comment_status(uuid,text,text),app.admin_delete_comment(uuid)
        TO foodmap_interaction;
    END IF;
    IF to_regclass('app.comment_moderation_notices') IS NOT NULL THEN
      REVOKE EXECUTE ON FUNCTION app.admin_comments(text,text,text,timestamptz,uuid,integer),
        app.admin_set_comment_status(uuid,text,text),app.admin_delete_comment(uuid),
        app.unread_interaction_message_count(),app.interaction_messages(timestamptz,text,integer)
        FROM foodmap_interaction;
      GRANT EXECUTE ON FUNCTION app.admin_comments(text,text,text,timestamptz,uuid,integer,boolean),
        app.admin_set_comment_status(uuid,text,text,boolean),app.admin_delete_comment(uuid,text,boolean),
        app.admin_recent_operations(),app.admin_activity_week()
        TO foodmap_interaction;
    END IF;
    IF to_regclass('app.user_activity_log') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION app.admin_user_account(uuid),
        app.log_user_activity(text,text,text,jsonb),
        app.admin_comment_by_id(uuid),
        app.admin_users(text,timestamptz,bigint,integer),
        app.admin_user_activities(text,text,text,timestamptz,bigint,integer)
        TO foodmap_interaction;
    END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='foodmap_api') THEN
      GRANT foodmap_interaction TO foodmap_api;
    END IF;
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='foodmap_api') THEN GRANT foodmap_reader TO foodmap_api; END IF;
END $$;
