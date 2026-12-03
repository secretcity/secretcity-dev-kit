// The engine child never receives BASELINE_CHECK_* (the baseline checker's own variables), whatever
// the shell held: the real `runEngine` port forks a stand-in engine that records its environment.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";
import { makeContext } from "./infra.mjs";

const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

test("the engine child's environment has no BASELINE_CHECK_* and keeps the rest", async () => {
  const base = mkdtempSync(join(tmpdir(), "engine-env-"));
  roots.push(base);
  const clone = realpathSync(base);
  mkdirSync(join(clone, "tooling", "kit"), { recursive: true });
  const record = join(clone, "engine-saw.json");
  writeFileSync(
    join(clone, "tooling", "kit", "infra.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(record)}, JSON.stringify(Object.keys(process.env)));
process.disconnect();
`,
  );
  const ctx = makeContext({
    command: "plan",
    base: `${clone}/`,
    overrides: { out: () => {}, err: () => {} },
  });
  process.env.BASELINE_CHECK_SECRETS = "placeholder";
  process.env.KIT_ENGINE_ENV_CONTROL = "kept";
  let exit;
  try {
    exit = await ctx.runEngine({
      folder: clone,
      engineCommand: "plan-engine",
      stackKey: "app",
      start: { args: [], commit: "a".repeat(40), remote: "https://github.com/acme/demo-app" },
    });
  } finally {
    delete process.env.BASELINE_CHECK_SECRETS;
    delete process.env.KIT_ENGINE_ENV_CONTROL;
  }
  expect(exit).toBe(0);
  const names = JSON.parse(readFileSync(record, "utf8"));
  expect(names.filter((name) => name.startsWith("BASELINE_CHECK_"))).toEqual([]);
  expect(names).toContain("KIT_ENGINE_ENV_CONTROL");
});

test("the engine's own environment preparation takes BASELINE_CHECK_* and ALCHEMY_* out before Alchemy is built", async () => {
  const base = mkdtempSync(join(tmpdir(), "engine-prep-"));
  roots.push(base);
  const ctx = makeContext({
    command: "plan-engine",
    base: `${realpathSync(base)}/`,
    env: {
      PATH: "/usr/bin",
      CLOUDFLARE_API_TOKEN: "t".repeat(40),
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    },
    overrides: { out: () => {}, err: () => {} },
  });
  const saved = { ...process.env };
  process.env.BASELINE_CHECK_SECRETS = "value-never-kept";
  process.env.ALCHEMY_PROFILE = "someone-else";
  try {
    // The real engine then fails (there is no stack file here); what matters is what it left behind.
    await ctx.engine.plan({ stage: "prod" }).catch(() => {});
    expect(Object.keys(process.env).filter((name) => name.startsWith("BASELINE_CHECK_"))).toEqual(
      [],
    );
    expect(process.env.ALCHEMY_PROFILE).toBeUndefined();
    expect(process.env.CI).toBe("true");
    expect(process.env.CLOUDFLARE_ACCOUNT_ID).toBe("a".repeat(32));
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  }
});
