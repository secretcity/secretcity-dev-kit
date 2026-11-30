import { expect, test } from "vite-plus/test";
import {
  adaptLocalMigrateScript,
  computeTemplate,
  describeDrift,
} from "./sync-create-app-template.mjs";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const templateApp = fileURLToPath(
  new URL("../../packages/create-app/template/app/", import.meta.url),
);

function onDisk(folder, prefix = "") {
  const files = new Map();
  for (const name of readdirSync(join(folder, prefix))) {
    const relative = prefix ? `${prefix}/${name}` : name;
    if (statSync(join(folder, relative)).isDirectory()) {
      for (const [path, bytes] of onDisk(folder, relative)) files.set(path, bytes);
    } else {
      files.set(relative, readFileSync(join(folder, relative)));
    }
  }
  return files;
}

test("packages/create-app/template/app is a current copy of the template app", () => {
  expect(describeDrift(computeTemplate(), onDisk(templateApp))).toEqual([]);
});

test("describeDrift names missing, changed and extra files", () => {
  const wanted = new Map([
    ["a.ts", Buffer.from("1")],
    ["b.ts", Buffer.from("2")],
  ]);
  const actual = new Map([
    ["a.ts", Buffer.from("x")],
    ["c.ts", Buffer.from("3")],
  ]);
  expect(describeDrift(wanted, actual)).toEqual([
    "changed  a.ts",
    "missing  b.ts",
    "extra    c.ts",
  ]);
});

test("the local D1 script runs from the generated app's own folder", () => {
  const adapted = adaptLocalMigrateScript(
    readFileSync(fileURLToPath(new URL("./migrate-local-d1.mjs", import.meta.url)), "utf8"),
  );
  expect(adapted).toContain('new URL("./", import.meta.url)');
  expect(adapted).toContain('const MIGRATIONS_FROM_APP = "migrations";');
  expect(() => adaptLocalMigrateScript("nothing to adapt")).toThrow(/no longer contains/);
});

test("the template's service.yaml carries no app's sign-in settings", async () => {
  const { withoutSignInSettings } = await import("./sync-create-app-template.mjs");
  const source = [
    "id: app",
    "access:",
    "  # the team",
    '  teamDomain: "https://team.cloudflareaccess.com"',
    "  adminEmails:",
    "    - me@example.com",
    "  memberEmails: []",
    '  loginMethod: "Company SSO (Federated)"',
    "",
  ].join("\n");
  const blank = withoutSignInSettings(source);
  expect(blank).toContain("# the team");
  expect(blank).toContain('teamDomain: ""');
  expect(blank).toContain("adminEmails: []");
  expect(blank).toContain('loginMethod: ""');
  expect(blank).not.toMatch(/example\.com|Company SSO|team\.cloudflareaccess/);
  expect(withoutSignInSettings("id: app\n")).toBe("id: app\n");
  const own = withoutSignInSettings(
    "id: app\nalchemy:\n  stateStore:\n    domain: state.example.com\ncloudflare:\n  x: 1\n  domain: app.example.com\n",
  );
  expect(own).not.toMatch(/alchemy|stateStore|example\.com/);
  expect(own).toContain("cloudflare:");
});
