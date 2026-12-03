import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import config from "../../vite.config.ts";

const scripts = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).scripts;

/** Scripts that talk to a Cloudflare account, or start something that could. */
const ACCOUNT_SCRIPTS = [
  "deploy",
  "infra:plan",
  "infra:apply",
  "infra:drift",
  "infra:unlock",
  "infra:deploy",
  "state:check",
  "state:bootstrap",
  "state:export",
];

describe("vp run caching", () => {
  test("package scripts are never cached, so a script that talks to an account always runs", () => {
    expect(config.run.cache.scripts).toBe(false);
  });

  test("every account script is a package script, not a cacheable task", () => {
    for (const name of ACCOUNT_SCRIPTS) {
      expect(scripts[name], name).toBeDefined();
      expect(config.run.tasks?.[name], `${name} must not be a cached task`).toBeUndefined();
    }
  });

  test("a task that talks to an account turns its cache off", () => {
    for (const [name, task] of Object.entries(config.run.tasks ?? {})) {
      const text = `${name} ${task.command ?? ""}`;
      if (/infra|deploy|state|alchemy|preview/.test(text)) {
        expect(task.cache, name).toBe(false);
      }
    }
  });
});
