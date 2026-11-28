/// <reference types="node" />

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

/**
 * SHA-256 of every baseline migration a released baseline shipped. Apps have applied these files,
 * and Alchemy refuses to deploy when an applied file's bytes change (RewrittenMigrationHistoryError),
 * so a released migration is never edited, not even a comment (BL-202). Change the schema with a
 * new forward migration (`9004_...`) and add its hash here when it ships.
 */
const RELEASED_MIGRATION_SHA256: Readonly<Record<string, string>> = {
  "0001_users_and_app_settings.sql":
    "d88713eb465165ebbba037214deae48a21e3fe84b236f0037eb43412ed99308e", // gitleaks:allow (a SHA-256, not a secret)
  "0002_branding_and_user_preferences.sql":
    "a088ca81c2c2d26ecaf63e70d0b7801e1f7f6106bf85f6214270e3d6609c2a85", // gitleaks:allow (a SHA-256, not a secret)
  "0003_app_user_directory_management.sql":
    "4d2fac05ef943c75a06d33ccce916c533bc828fd5c58bef6ab73d3673aade6c8", // gitleaks:allow (a SHA-256, not a secret)
  "0004_secretcity_theme.sql": "f2cec96c9999f9cb331c6af48f55a5a08b0e679e9626c257e13c75e8e0826a3b", // gitleaks:allow (a SHA-256, not a secret)
};

/**
 * Released in 0.4.0 and 0.7.0 for an integration the 1.0 kit does not ship, and left out of 1.0.
 * A database that applied them keeps its own unchanged copies (BL-202 allows them); new apps never
 * create these tables.
 */
const RETIRED_IN_1_0 = ["9001_baseline_app_user_profiles.sql", "9002_baseline_module_policy.sql"];

const migrationsDirectory = join(import.meta.dirname, "..", "migrations");

test("released baseline migrations are byte-for-byte unchanged", () => {
  for (const [file, expected] of Object.entries(RELEASED_MIGRATION_SHA256)) {
    const actual = createHash("sha256")
      .update(readFileSync(join(migrationsDirectory, file)))
      .digest("hex");
    expect(actual, `${file} was edited after release; add a new forward migration instead`).toBe(
      expected,
    );
  }
});

test("every migration file is either released or new", () => {
  const files = readdirSync(migrationsDirectory).filter((file) => file.endsWith(".sql"));
  for (const file of Object.keys(RELEASED_MIGRATION_SHA256)) expect(files).toContain(file);
  for (const file of RETIRED_IN_1_0) expect(files).not.toContain(file);
});
