-- Baseline, next release: the admin switch for the assistant panel, one row per deployment.
-- No row: the admin has not chosen, and the panel follows the default (on). The app's code can
-- still lock it with service.yaml frame.assistant.enabled, which wins over this row.
CREATE TABLE IF NOT EXISTS app_assistant_panel (
  deployment_key TEXT NOT NULL PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
