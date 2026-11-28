-- Promote the new secretcity theme over both pre-change defaults.
UPDATE app_settings
SET setting_value = 'secretcity'
WHERE setting_key = 'theme_preset' AND setting_value IN ('kumo', 'fedramp');
