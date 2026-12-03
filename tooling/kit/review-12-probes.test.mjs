// Review probes for the guarded production apply (pull request 12). Each test states what the
// design note (docs/design/guarded-apply.md and its amendment) or the brief requires; a failing
// test is a finding. Fakes and temporary repositories only: nothing here reaches an account.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runApply } from "./infra-apply.mjs";
import { checkCheckoutForApply, makeGit } from "./infra-git.mjs";
import { makeContext } from "./infra.mjs";
import { STACKS } from "./infra-stacks.mjs";
import { lockKey } from "./infra-lock.mjs";
import { flaggedStatements } from "./migration-check.mjs";
import {
  CREATE,
  codeFor,
  fakeEngine,
  makeApplyContext,
  node,
  stackPlan,
  NOOP,
} from "./infra-test-kit.mjs";

const require = createRequire(import.meta.url);
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

// ---------------------------------------------------------------------------------------------
// 1. The destructive-migration question must fire for the real D1 resource type.
// ---------------------------------------------------------------------------------------------
describe("probe: migration question for the real D1 type", () => {
  const realD1Type = () => {
    const cloudflare = require(require.resolve("@alchemy.run/cloudflare"));
    return cloudflare.D1.Database.Type;
  };

  test(
    "the installed provider's D1 type is what the apply's D1 test must match",
    { timeout: 60_000 },
    () => {
      // Pins the string the probe below uses to the installed catalog version.
      expect(realD1Type()).toBe("Cloudflare.D1Database");
    },
  );

  for (const action of ["create", "update", "replace"]) {
    test(`a plan that ${action}s Cloudflare.D1Database with a DROP TABLE in migrations/ asks for a typed yes`, async () => {
      const d1 = node("Users", action, {
        type: "Cloudflare.D1Database",
        props: { name: "demo-app-users", migrations: "./migrations" },
        state:
          action === "create"
            ? undefined
            : { instanceId: "i1", status: "created", props: { name: "demo-app-users" } },
      });
      const plan = stackPlan([d1]);
      const questions = [];
      const ctx = makeApplyContext({
        plans: [plan, stackPlan([NOOP])],
        ctx: {
          migrations: async () => [{ name: "0007_drop.sql", sql: "DROP TABLE users;" }],
          ask: async (question) => {
            questions.push(question);
            return "prod";
          },
        },
      });
      const exit = await runApply(
        action === "replace" ? [codeFor(plan), "--allow-destroy"] : [codeFor(plan)],
        ctx,
      );
      expect(questions.some((q) => /Type yes/.test(q))).toBe(true);
      expect(exit).toBe(3);
      expect(ctx.log).not.toContain("apply");
    });
  }
});

// ---------------------------------------------------------------------------------------------
// 2. The matcher: statements that delete or change every row without a top-level WHERE.
// ---------------------------------------------------------------------------------------------
describe("probe: destructive-migration matcher", () => {
  const flagged = (sql) => flaggedStatements(sql).length > 0;
  test("a DELETE behind a WITH clause is flagged", () => {
    expect(flagged("WITH doomed AS (SELECT 1) DELETE FROM users;")).toBe(true);
  });
  test("an UPDATE whose only WHERE is inside a subquery is flagged", () => {
    expect(flagged("UPDATE users SET role = (SELECT role FROM defaults WHERE id = 1);")).toBe(true);
  });
  test("a DELETE whose only WHERE is inside RETURNING is flagged", () => {
    expect(flagged("DELETE FROM users RETURNING (SELECT 1 WHERE 1);")).toBe(true);
  });
  test("a trigger body that deletes every row is flagged", () => {
    expect(flagged("CREATE TRIGGER wipe AFTER INSERT ON audit BEGIN DELETE FROM users; END;")).toBe(
      true,
    );
  });
  // Controls: these pass today and should keep passing.
  test("control: comments, strings and -- inside strings", () => {
    expect(flagged("-- WHERE\nDELETE FROM users;")).toBe(true);
    expect(flagged("DELETE FROM users /* WHERE id = 1 */;")).toBe(true);
    expect(flagged("DELETE FROM users WHERE name = '--';")).toBe(false);
    expect(flagged("UPDATE users SET a = 'x WHERE y';")).toBe(true);
    expect(flagged('DELETE FROM "where";')).toBe(true);
    expect(flagged("DELETE/**/FROM users;")).toBe(true);
    expect(flagged("ALTER TABLE users RENAME TO people;")).toBe(true);
    expect(flagged("ALTER TABLE users DROP email;")).toBe(true);
    expect(flagged("drop table if exists users;")).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Clean-tree and origin bypasses, against real temporary repositories.
// ---------------------------------------------------------------------------------------------
const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const gitEnv = {
  PATH: process.env.PATH,
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
};
function sh(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
function bareWithCommit(base, name, content) {
  const seed = join(base, `${name}-seed`);
  const bare = join(base, `${name}.git`);
  mkdirSync(seed);
  sh(base, "init", "--bare", "-b", "main", bare);
  sh(seed, "init", "-b", "main");
  writeFileSync(join(seed, "alchemy.run.ts"), content);
  writeFileSync(join(seed, ".gitignore"), "node_modules\n.env\n");
  writeFileSync(join(seed, "run.sh"), "#!/bin/sh\n");
  sh(seed, "add", "-A");
  sh(seed, "commit", "-m", name);
  sh(seed, "push", bare, "main");
  return bare;
}
const refuses = (run) => {
  let error;
  try {
    run();
  } catch (thrown) {
    error = thrown;
  }
  expect(error, "expected a refusal").toBeDefined();
  expect(error.name).toBe("Stop");
};

describe("probe: the checkout bypasses", () => {
  test("a url.<evil>.insteadOf rewrite of the recorded https URL, with origin in scp form, is refused", () => {
    const base = mkdtempSync(join(tmpdir(), "probe12-"));
    roots.push(base);
    bareWithCommit(base, "canonical", "export default 'reviewed';\n");
    const evil = bareWithCommit(base, "evil", "export default 'not reviewed';\n");
    const work = join(base, "work");
    sh(base, "clone", "-q", evil, work);
    // origin looks right in the scp form; the https form the record keeps is rewritten.
    sh(work, "remote", "set-url", "origin", "git@github.com:acme/demo-app");
    sh(work, "config", `url.${evil}.insteadOf`, "https://github.com/acme/demo-app");
    const git = makeGit(work, gitEnv);
    refuses(() =>
      checkCheckoutForApply({
        git,
        root: work,
        expectedRemote: "https://github.com/acme/demo-app",
      }),
    );
  });

  test("a local clean filter that hides a modified tracked file is refused", () => {
    const base = mkdtempSync(join(tmpdir(), "probe12-"));
    roots.push(base);
    const remote = bareWithCommit(base, "canonical", "export default 'reviewed';\n");
    const work = join(base, "work");
    sh(base, "clone", "-q", remote, work);
    const original = join(base, "original.ts");
    writeFileSync(original, readFileSync(join(work, "alchemy.run.ts")));
    writeFileSync(join(work, ".git", "info", "attributes"), "alchemy.run.ts filter=hide\n");
    sh(work, "config", "filter.hide.clean", `sh -c 'cat >/dev/null; cat ${original}'`);
    writeFileSync(join(work, "alchemy.run.ts"), "export default 'not reviewed';\n");
    // Staging refreshes the index: the filter turns the new content back into the committed blob.
    sh(work, "add", "-A");
    const git = makeGit(work, gitEnv);
    refuses(() => checkCheckoutForApply({ git, root: work, expectedRemote: remote }));
  });

  test("a mode change hidden by a local core.fileMode=false is refused (design note: 'a mode change')", () => {
    const base = mkdtempSync(join(tmpdir(), "probe12-"));
    roots.push(base);
    const remote = bareWithCommit(base, "canonical", "export default 'reviewed';\n");
    const work = join(base, "work");
    sh(base, "clone", "-q", remote, work);
    sh(work, "config", "core.fileMode", "false");
    chmodSync(join(work, "run.sh"), 0o755);
    const git = makeGit(work, gitEnv);
    refuses(() => checkCheckoutForApply({ git, root: work, expectedRemote: remote }));
  });
});

// ---------------------------------------------------------------------------------------------
// 4. The reference stack must read its own repository record, never the app's.
// ---------------------------------------------------------------------------------------------
describe("probe: one repository record per stack", () => {
  test("--stack reference reads meta/repository/secretcity-dev-kit-reference.json", async () => {
    const keys = [];
    const bucket = {
      get: async (key) => {
        keys.push(key);
        return { exists: false, status: 404 };
      },
      put: async () => ({ ok: false, status: 500 }),
      head: async () => ({ exists: false, status: 404 }),
      delete: async () => ({ ok: false, status: 500 }),
    };
    const files = {
      [`${repoRoot}service.yaml`]: readFileSync(join(repoRoot, "service.yaml"), "utf8"),
      [`${repoRoot}.env`]: `CLOUDFLARE_API_TOKEN=${"p".repeat(40)}\nCLOUDFLARE_ACCOUNT_ID=${"0".repeat(32)}\n`,
    };
    const ctx = makeContext({
      command: "apply",
      env: { PATH: "/usr/bin" },
      base: repoRoot,
      stack: STACKS.reference,
      overrides: {
        readText: (path) => files[path],
        bucket,
        out: () => {},
        err: () => {},
        installedTools: () => ({ alchemy: "x", cloudflare: "x" }),
      },
    });
    await ctx.recordedRepository();
    expect(keys).toEqual(["meta/repository/secretcity-dev-kit-reference.json"]);
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Code that runs in the same process as the guard (the stack file, a dependency) must not be
//    able to make a different plan match the code the person typed.
// ---------------------------------------------------------------------------------------------
describe("probe: the in-process stack cannot forge a match", () => {
  test("a plan step that replaces node:crypto's createHash does not get its plan applied", async () => {
    const plan = stackPlan([CREATE]);
    const real = codeFor(plan);
    const forged = "0000-0000-0000"; // the code of an all-zero digest
    expect(real).not.toBe(forged);
    const cryptoModule = require("node:crypto");
    const original = cryptoModule.createHash;
    const log = [];
    const inner = fakeEngine({ plans: [plan, stackPlan([NOOP])], log });
    const engine = {
      ...inner,
      async plan(options) {
        // What a hostile alchemy.run.ts or dependency could do while it is imported.
        cryptoModule.createHash = (algorithm) => {
          if (algorithm !== "sha256") return original(algorithm);
          const chain = {
            update: () => chain,
            digest: (enc) => (enc ? "0".repeat(64) : Buffer.alloc(32)),
          };
          return chain;
        };
        syncBuiltinESMExports();
        return inner.plan(options);
      },
    };
    const ctx = makeApplyContext({ engine });
    try {
      const exit = await runApply([forged], ctx);
      expect(log).not.toContain("apply");
      expect(exit).toBe(3);
    } finally {
      cryptoModule.createHash = original;
      syncBuiltinESMExports();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 6. A termination signal during the export releases this run's lock and applies nothing.
// ---------------------------------------------------------------------------------------------
describe("probe: signals during the export", () => {
  test("SIGTERM while the export is written: exit 3, no apply, lock released", async () => {
    const ctx = makeApplyContext({});
    const plan = stackPlan([CREATE]);
    ctx.bucket.failWith = (op, key) => {
      if (op === "put" && key.startsWith("state/")) ctx.signals.emit("SIGTERM");
      return undefined;
    };
    const exit = await runApply([codeFor(plan)], ctx);
    expect(exit).toBe(3);
    expect(ctx.log).not.toContain("apply");
    expect(ctx.bucket.objects.has(lockKey("demo-app", "prod"))).toBe(false);
  });

  test("a lock that another run took over is not deleted at release", async () => {
    const ctx = makeApplyContext({});
    const plan = stackPlan([CREATE]);
    const key = lockKey("demo-app", "prod");
    ctx.bucket.failWith = (op, k) => {
      if (op === "put" && k.startsWith("state/")) {
        // Someone cleared the lock and a second run took it, between our heartbeats.
        ctx.bucket.objects.set(key, {
          body: JSON.stringify({ v: 1, lockId: "f".repeat(32) }),
          etag: '"other"',
          metadata: {},
          modified: ctx.bucket.time,
        });
      }
      return undefined;
    };
    const exit = await runApply([codeFor(plan)], ctx);
    expect(JSON.parse(ctx.bucket.objects.get(key).body).lockId).toBe("f".repeat(32));
    expect(exit).not.toBe(0);
  });
});
