/// <reference types="node" />

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

test("the secretcity theme migration promotes the former defaults", () => {
  const database = new DatabaseSync(":memory:");
  try {
    for (const migration of [
      "0001_users_and_app_settings.sql",
      "0002_branding_and_user_preferences.sql",
      "0003_app_user_directory_management.sql",
    ]) {
      database.exec(readFileSync(join(import.meta.dirname, "..", "migrations", migration), "utf8"));
    }
    const insertSetting = database.prepare(
      "INSERT INTO app_settings (deployment_key, setting_key, setting_value, updated_by) VALUES (?, 'theme_preset', ?, ?)",
    );
    insertSetting.run("old-kumo", "kumo", "test-admin");
    insertSetting.run("old-fedramp", "fedramp", "test-admin");

    database.exec(
      readFileSync(
        join(import.meta.dirname, "..", "migrations", "0004_secretcity_theme.sql"),
        "utf8",
      ),
    );

    const readSetting = database.prepare(
      "SELECT setting_value FROM app_settings WHERE deployment_key = ? AND setting_key = ?",
    );
    expect(readSetting.get("old-kumo", "theme_preset")).toEqual({ setting_value: "secretcity" });
    expect(readSetting.get("old-fedramp", "theme_preset")).toEqual({
      setting_value: "secretcity",
    });
  } finally {
    database.close();
  }
});
