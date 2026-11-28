CREATE TABLE IF NOT EXISTS app_users (
  deployment_key TEXT NOT NULL,
  access_subject TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (deployment_key, access_subject),
  UNIQUE (deployment_key, email)
);

CREATE INDEX IF NOT EXISTS app_users_by_role
  ON app_users (deployment_key, role, email);

CREATE TABLE IF NOT EXISTS app_settings (
  deployment_key TEXT NOT NULL,
  setting_key TEXT NOT NULL CHECK (
    setting_key IN ('application_title', 'theme_preset', 'color_mode')
  ),
  setting_value TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (deployment_key, setting_key)
);
