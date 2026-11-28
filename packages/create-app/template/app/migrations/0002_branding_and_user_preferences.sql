CREATE TABLE IF NOT EXISTS app_branding (
  deployment_key TEXT NOT NULL PRIMARY KEY,
  logo_url TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    logo_url = '' OR (
      substr(logo_url, 1, 1) = '/' AND substr(logo_url, 1, 2) <> '//'
    )
  )
);

CREATE TABLE IF NOT EXISTS app_user_preferences (
  deployment_key TEXT NOT NULL,
  access_subject TEXT NOT NULL,
  color_mode TEXT NOT NULL DEFAULT 'system' CHECK (color_mode IN ('system', 'light', 'dark')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (deployment_key, access_subject)
);

INSERT OR IGNORE INTO app_user_preferences (deployment_key, access_subject)
SELECT deployment_key, access_subject FROM app_users;

DELETE FROM app_settings WHERE setting_key = 'color_mode';
