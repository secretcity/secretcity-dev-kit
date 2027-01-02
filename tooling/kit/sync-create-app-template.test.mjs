import { expect, test } from "vite-plus/test";
import { isLocalTemplateEntry } from "../../packages/create-app/src/template-files.ts";
import { computeTemplate, describeDrift, templateDrift } from "./sync-create-app-template.mjs";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const templateApp = fileURLToPath(
  new URL("../../packages/create-app/template/app/", import.meta.url),
);

function onDisk(folder, prefix = "") {
  const files = new Map();
  for (const name of readdirSync(join(folder, prefix))) {
    const relative = prefix ? `${prefix}/${name}` : name;
    if (isLocalTemplateEntry(name, prefix))
      throw new Error(`Unexpected local template entry: ${relative}`);
    if (statSync(join(folder, relative)).isDirectory()) {
      for (const [path, bytes] of onDisk(folder, relative)) files.set(path, bytes);
    } else {
      files.set(relative, readFileSync(join(folder, relative)));
    }
  }
  return files;
}

test("packages/create-app/template/app is a current copy of the template app", () => {
  expect(
    templateDrift(computeTemplate(), onDisk(templateApp)),
    "The template is out of date: run `vp run create-app:sync-template`.",
  ).toEqual([]);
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
    "  emailDomains: [example.com]",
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
  const pinned = withoutSignInSettings(
    'id: app\ncloudflare:\n  deploymentOwner: alchemy\n  accountId: "0123456789abcdef0123456789abcdef"\n',
  );
  expect(pinned).not.toMatch(/accountId|0123456789abcdef/);
  expect(pinned).toContain("deploymentOwner: alchemy");
  const own = withoutSignInSettings(
    "id: app\nalchemy:\n  stateStore:\n    domain: state.example.com\ncloudflare:\n  x: 1\n  domain: app.example.com\n",
  );
  expect(own).not.toMatch(/alchemy|stateStore|example\.com/);
  expect(own).toContain("cloudflare:");
  // A pending Worker adoption is the app's own too; an alchemy block with other settings keeps them.
  const adopting = withoutSignInSettings(
    "id: app\nalchemy:\n  adoptWorker: app\n  external:\n    - binding: X\n      owner: y\n",
  );
  expect(adopting).not.toMatch(/adoptWorker/);
  expect(adopting).toContain("external:");
  expect(withoutSignInSettings("id: app\nalchemy:\n  adoptWorker: app\n")).toBe("id: app\n");
});

test("templateDrift exempts infra/app.ts only in an app (a folder with kit-app.json)", () => {
  const folder = mkdtempSync(join(tmpdir(), "template-drift-"));
  try {
    const wanted = new Map([
      ["infra/app.ts", Buffer.from("kit")],
      ["a.ts", Buffer.from("1")],
    ]);
    const edited = new Map([
      ["infra/app.ts", Buffer.from("the app's own")],
      ["a.ts", Buffer.from("1")],
    ]);
    expect(templateDrift(wanted, edited, folder)).toEqual(["changed  infra/app.ts"]);
    writeFileSync(join(folder, "kit-app.json"), "{}");
    expect(templateDrift(wanted, edited, folder)).toEqual([]);
    const other = new Map([
      ["infra/app.ts", Buffer.from("the app's own")],
      ["a.ts", Buffer.from("changed")],
    ]);
    expect(templateDrift(wanted, other, folder)).toEqual(["changed  a.ts"]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
