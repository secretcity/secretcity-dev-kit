CREATE TABLE IF NOT EXISTS app_user_invites (
  deployment_key TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (deployment_key, email),
  CHECK (length(trim(display_name)) BETWEEN 1 AND 80)
);

CREATE TRIGGER IF NOT EXISTS app_user_invite_reject_active_email
BEFORE INSERT ON app_user_invites
WHEN EXISTS (
  SELECT 1 FROM app_users
  WHERE deployment_key = NEW.deployment_key AND email = NEW.email
)
BEGIN
  SELECT RAISE(ABORT, 'App user is already active.');
END;

CREATE TRIGGER IF NOT EXISTS app_user_invite_remove_after_activation
AFTER INSERT ON app_users
BEGIN
  DELETE FROM app_user_invites
  WHERE deployment_key = NEW.deployment_key AND email = NEW.email;
END;

CREATE TRIGGER IF NOT EXISTS app_user_preferences_remove_after_user_deletion
AFTER DELETE ON app_users
WHEN OLD.access_subject IS NOT NULL
BEGIN
  DELETE FROM app_user_preferences
  WHERE deployment_key = OLD.deployment_key AND access_subject = OLD.access_subject;
END;
