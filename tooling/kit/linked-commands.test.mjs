import { spawnSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, test } from "vite-plus/test";

// Node resolves a linked command's module URL but can leave the link in argv[1].
const source = resolve(import.meta.dirname, "../..");
const tmp = mkdtempSync(join(tmpdir(), "kit commands-"));
const linked = join(tmp, "linked checkout");
const fixture = join(tmp, "incomplete");
const env = { HOME: tmp, PATH: process.env.PATH };
mkdirSync(fixture);
symlinkSync(source, linked, "dir");
symlinkSync(fixture, join(tmp, "linked fixture"), "dir");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// Keep the tools and dependencies, omit their required inputs.
mkdirSync(join(fixture, "packages/create-app/src"), { recursive: true });
copyFileSync(
  join(source, "packages/create-app/src/template-files.ts"),
  join(fixture, "packages/create-app/src/template-files.ts"),
);
const checks = [
  ["design-system/generate-tokens", "service.yaml"],
  ["brand/generate-brand", "service.yaml"],
  ["kit/sync-frame-settings", "service.yaml"],
  ["kit/sync-create-app-template", "apps/web"],
  ["kit/check-portable", "packages/ui/package.json"],
  ["kit/agents-index", "AGENTS.md"],
];
for (const folder of ["", "tooling/kit", "tooling/brand", "tooling/design-system"]) {
  mkdirSync(join(fixture, folder), { recursive: true });
  const deps = join(source, folder, "node_modules");
  if (existsSync(deps)) symlinkSync(deps, join(fixture, folder, "node_modules"), "dir");
}
mkdirSync(join(fixture, "packages/ui"), { recursive: true });
for (const part of ["src", "themes"]) {
  symlinkSync(join(source, "packages/ui", part), join(fixture, "packages/ui", part), "dir");
}
copyFileSync(
  join(source, "tooling/design-system/theme.mjs"),
  join(fixture, "tooling/design-system/theme.mjs"),
);

function run(...args) {
  return spawnSync(process.execPath, args, { cwd: tmp, encoding: "utf8", env, timeout: 10000 });
}

test.each(checks)("a linked %s still reports its missing input", (name, missing) => {
  const file = "tooling/" + name + ".mjs";
  copyFileSync(join(source, file), join(fixture, file));
  const result = run(join(tmp, "linked fixture", file), "--check");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("ENOENT");
  expect(result.stderr.replaceAll("\\", "/")).toContain(missing);
});

test("the linked migration sync copies baseline SQL and preserves the app's files", () => {
  const file = "tooling/kit/sync-baseline-migrations.mjs";
  copyFileSync(join(source, file), join(fixture, file));
  const from = join(fixture, "packages/app-worker/migrations");
  const to = join(fixture, "migrations");
  mkdirSync(from, { recursive: true });
  mkdirSync(to);
  writeFileSync(join(from, "0001_setup.sql"), "-- baseline\n");
  writeFileSync(join(to, "0142_app.sql"), "-- owned by the app\n");
  const result = run(join(tmp, "linked fixture", file));
  expect(result.status).toBe(0);
  expect(readFileSync(join(to, "0001_setup.sql"), "utf8")).toBe("-- baseline\n");
  expect(readFileSync(join(to, "0142_app.sql"), "utf8")).toBe("-- owned by the app\n");
});

/** @type {Array<[string, string[], number, string]>} */
const refusals = [
  ["kit/init-app", ["--id", "!"], 1, "--id must be a lowercase slug"],
  ["kit/kit-files", ["--unknown"], 2, "unknown argument"],

  ["catalog/src/validate-service-manifest", [], 1, "no service.yaml"],
  ["kit/check-upstream", ["--unknown"], 2, "unknown argument"],
  ["kit/check-overlay", ["--unknown"], 2, "unknown argument"],
  ["kit/pr-preview", ["--dry-run"], 2, "Usage:"],
  ["kit/pr-preview-plan", [], 2, ""],
  ["kit/state-check", ["--bad"], 2, "usage:"],
];
test.each(refusals)("a linked %s rejects invalid input", (name, args, code, message) => {
  const result = run(join(linked, "tooling", name + ".mjs"), ...args);
  expect(result.status).toBe(code);
  if (message) expect(result.stderr).toContain(message);
  else expect(result.stdout + result.stderr).toBe("");
});

test("the standalone overlay check completes with the upstream check's verdict", () => {
  const check = (name) => run(join(source, "tooling/kit", name + ".mjs"), "--unknown");
  const direct = check("check-overlay");
  expect(direct.status).toBe(2);
  expect(direct.stderr).toBe(check("check-upstream").stderr);
});

test("importing the linked commands leaves the caller in control", () => {
  const files = [...checks, ...refusals].map(([name]) => join(linked, "tooling", name + ".mjs"));
  files.push(join(linked, "tooling/kit/sync-baseline-migrations.mjs"));
  const imports = files.map((file) => "import " + JSON.stringify(pathToFileURL(file).href) + ";");
  const result = run(
    "--input-type=module",
    "-e",
    imports.join("\n") + '\nconsole.log("imported")',
    files[0],
    "--check",
  );
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe("imported");
  expect(result.stderr).toBe("");
});
