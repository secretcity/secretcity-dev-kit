// Review probes, round 5 (infra/app.ts becomes an app-owned file). Each case should fail if the
// claimable area were wider than the one file, or if the file were not claimable at all.
import { describe, expect, test } from "vite-plus/test";
import {
  CLAIMABLE,
  checkPathEntry,
  DEFAULT_PATHS,
  DEFAULT_VALUES,
  parseKitApp,
} from "./upgradability.ts";

// A snapshot that holds the stack and its app file, as the kit does once the stack owns the Worker.
const kitFiles = [
  "alchemy.run.ts",
  "infra/app.ts",
  "migrations/0001_users_and_app_settings.sql",
  "packages/ui/themes/secretcity/tokens.json",
  "apps/web/src/routes/__root.tsx",
];
const manifest = (paths: readonly string[]) =>
  JSON.stringify({
    schemaVersion: 1,
    upstream: "tracked",
    kit: { repository: "https://github.com/secretcity/secretcity-dev-kit.git", tag: "v2.0.0" },
    paths,
    values: DEFAULT_VALUES,
  });

describe("round 5 probes: infra/app.ts", () => {
  test("it is in both the default list and the claimable list, as one file (no final slash)", () => {
    expect(DEFAULT_PATHS).toContain("infra/app.ts");
    expect(CLAIMABLE).toContain("infra/app.ts");
    expect(CLAIMABLE).not.toContain("infra/");
    expect(DEFAULT_PATHS.every((entry) => checkPathEntry(entry, kitFiles).length === 0)).toBe(true);
  });

  test("the default manifest is valid against a snapshot that ships infra/app.ts", () => {
    expect(parseKitApp(manifest(DEFAULT_PATHS), { kitFiles }).ok).toBe(true);
  });

  test("a manifest without infra/app.ts (the app keeps it the kit's) is still valid", () => {
    const paths = DEFAULT_PATHS.filter((entry) => entry !== "infra/app.ts");
    expect(parseKitApp(manifest(paths), { kitFiles }).ok).toBe(true);
  });

  test("the claim is exactly the file, even when the snapshot ships it", () => {
    expect(checkPathEntry("infra/app.ts", kitFiles)).toEqual([]);
  });

  test.each([
    "infra/",
    "infra",
    "infra/app.ts/",
    "infra/app.ts/x.ts",
    "infra/app.tsx",
    "infra/app.ts.bak",
    "infra/app.js",
    "infra/stack.ts",
    "infra/App.ts",
    "Infra/app.ts",
    "INFRA/APP.TS",
    "alchemy.run.ts",
    "infra/../alchemy.run.ts",
    "infra/./app.ts",
    "./infra/app.ts",
    "/infra/app.ts",
    "infra//app.ts",
    "infra\\app.ts",
    "infra/app.ts ",
    "infra/app.ts\u0000",
    "infra/app.ts\n",
    "infra​/app.ts",
    "infra/аpp.ts",
    "infra∕app.ts",
    "infra／app.ts",
    "infra/app․ts",
    "‮infra/app.ts",
    "infra/*.ts",
  ])("a claim wider than, or only like, infra/app.ts is refused: %j", (entry) => {
    expect(checkPathEntry(entry, kitFiles).length).toBeGreaterThan(0);
    expect(parseKitApp(manifest([entry]), { kitFiles }).ok).toBe(false);
  });
});
