import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import {
  CHECK_EXIT,
  LOCAL_STAGE,
  STATE_STORE_VERSION_BINDING,
  alchemyInvocation,
  bootstrapPlan,
  checkExitCode,
  checkReport,
  checkStateStore,
  confirmStoreCurrent,
  exportBucketName,
  makeReader,
  parseExpectedStoreVersion,
  readExpectedStoreVersion,
} from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const STORE = { backend: "cloudflare", workerName: "alchemy-state-store" };
const BUCKET = "alchemy-state-store-exports";

/** A reader that answers from a table of path to response, and fails the test on an unlisted path. */
function stubReader(table) {
  const calls = [];
  return {
    calls,
    async get(path) {
      calls.push(path);
      if (!(path in table)) throw new Error(`unexpected read: ${path}`);
      const answer = table[path];
      return typeof answer === "function" ? answer() : answer;
    },
  };
}
const ok = (result) => ({ status: 200, ok: true, body: { success: true, result } });
const settingsWith = (version) =>
  ok({
    bindings: [{ type: "plain_text", name: STATE_STORE_VERSION_BINDING, text: String(version) }],
  });
const notFound = (code, message = "") => ({
  status: 404,
  ok: false,
  body: { success: false, errors: [{ code, message }] },
});
const settingsPath = (name = "alchemy-state-store") =>
  `/accounts/${ACCOUNT}/workers/scripts/${name}/settings`;
const bucketPath = (name = BUCKET) => `/accounts/${ACCOUNT}/r2/buckets/${name}`;
/** The three reads of a private bucket: the bucket, its r2.dev setting and its custom domains. */
const privateBucket = (name = BUCKET) => ({
  [bucketPath(name)]: ok({ name }),
  [`${bucketPath(name)}/domains/managed`]: ok({ enabled: false }),
  [`${bucketPath(name)}/domains/custom`]: ok({ domains: [] }),
});

const check = (table, stateStore = STORE, expectedVersion = 8) =>
  checkStateStore({ reader: stubReader(table), accountId: ACCOUNT, stateStore, expectedVersion });

describe("the export bucket name", () => {
  test("is the store's name plus -exports, with underscores written as hyphens", () => {
    expect(exportBucketName()).toBe("alchemy-state-store-exports");
    expect(exportBucketName("acme_state")).toBe("acme-state-exports");
  });

  test("never matches an app stack's name, so no app stack can claim it", () => {
    // Stacks are named after service.yaml `id` and create `<id>-...` resources; the retained bucket
    // ends in -exports and starts with the store's name.
    expect(exportBucketName("my-app")).not.toBe("my-app-infra-state");
  });

  test("rejects a store name that cannot make a bucket name", () => {
    expect(() => exportBucketName("x".repeat(60))).toThrow(/valid bucket name/);
  });
});

describe("the expected store version", () => {
  test("is read from Alchemy's constant", () => {
    expect(parseExpectedStoreVersion("export const STATE_STORE_VERSION = 8 as const;")).toBe(8);
    expect(parseExpectedStoreVersion("nothing here")).toBeUndefined();
    expect(parseExpectedStoreVersion(undefined)).toBeUndefined();
  });

  test("the installed Alchemy says a version this check can read", () => {
    const version = readExpectedStoreVersion();
    expect(Number.isInteger(version)).toBe(true);
    expect(version).toBeGreaterThan(0);
  });
});

describe("state:check, one result per case", () => {
  test("missing: the Worker does not exist (Cloudflare error 10007)", async () => {
    const result = await check({
      [settingsPath()]: notFound(10007, "workers.api.error.script_not_found"),
      ...privateBucket(),
    });
    expect(result).toMatchObject({ store: "missing", bucket: "present" });
    expect(checkExitCode(result)).toBe(CHECK_EXIT.missing);
  });

  test("missing: a Worker with no versions is not a working store", async () => {
    const result = await check({
      [settingsPath()]: notFound(10000, "this Worker has no versions"),
      [bucketPath()]: notFound(10006),
    });
    expect(result).toMatchObject({ store: "missing", bucket: "missing" });
    expect(checkExitCode(result)).toBe(CHECK_EXIT.missing);
  });

  test("current: the recorded version is the one Alchemy expects, and the bucket is there", async () => {
    const result = await check({ [settingsPath()]: settingsWith(8), ...privateBucket() });
    expect(result).toMatchObject({ store: "current", bucket: "present", observed: 8, expected: 8 });
    expect(checkExitCode(result)).toBe(CHECK_EXIT.current);
  });

  test("outdated: the store records an older version", async () => {
    const result = await check({ [settingsPath()]: settingsWith(7), ...privateBucket() });
    expect(result).toMatchObject({ store: "outdated", observed: 7, expected: 8 });
    expect(checkExitCode(result)).toBe(CHECK_EXIT.outdated);
  });

  test("a current store whose bucket is missing still needs bootstrap (outdated exit code)", async () => {
    const result = await check({
      [settingsPath()]: settingsWith(8),
      [bucketPath()]: notFound(10006),
    });
    expect(result).toMatchObject({ store: "current", bucket: "missing" });
    expect(checkExitCode(result)).toBe(CHECK_EXIT.outdated);
    expect(checkReport(result).join("\n")).toMatch(/state:bootstrap/);
  });

  test("outdated: a custom domain that is not attached to a current store", async () => {
    const domain = "state.example.com";
    const store = { ...STORE, domain };
    const domainPath = `/accounts/${ACCOUNT}/workers/domains?hostname=${domain}`;
    const result = await check(
      { [settingsPath()]: settingsWith(8), ...privateBucket(), [domainPath]: ok([]) },
      store,
    );
    expect(result.store).toBe("outdated");
    expect(result.reason).toMatch(/not attached/);
  });

  test("current: the custom domain is attached to the store", async () => {
    const domain = "state.example.com";
    const store = { ...STORE, domain };
    const domainPath = `/accounts/${ACCOUNT}/workers/domains?hostname=${domain}`;
    const result = await check(
      {
        [settingsPath()]: settingsWith(8),
        ...privateBucket(),
        [domainPath]: ok([{ hostname: domain, service: "alchemy-state-store" }]),
      },
      store,
    );
    expect(result.store).toBe("current");
  });

  test("cannot tell: a refused read is never taken for a missing store", async () => {
    for (const status of [401, 403]) {
      const result = await check({
        [settingsPath()]: { status, ok: false, body: { success: false, errors: [] } },
        ...privateBucket(),
      });
      expect(result.store).toBe("unknown");
      expect(checkExitCode(result)).toBe(CHECK_EXIT.unknown);
    }
  });

  test("cannot tell: a server error, a 404 that is not 'no such Worker', or an unrecorded version", async () => {
    const cases = [
      { status: 500, ok: false, body: {} },
      notFound(99999, "something else"),
      ok({ bindings: [] }),
    ];
    for (const answer of cases) {
      const result = await check({ [settingsPath()]: answer, ...privateBucket() });
      expect(result.store).toBe("unknown");
      expect(checkExitCode(result)).toBe(CHECK_EXIT.unknown);
    }
  });

  test("cannot tell: a store newer than this Alchemy is left alone", async () => {
    const result = await check({ [settingsPath()]: settingsWith(9), ...privateBucket() });
    expect(result.store).toBe("unknown");
    expect(result.reason).toMatch(/newer/);
  });

  test("cannot tell: Alchemy's expected version could not be read", async () => {
    const result = await check({ ...privateBucket() }, STORE, null);
    expect(result.store).toBe("unknown");
    expect(checkExitCode(result)).toBe(CHECK_EXIT.unknown);
  });

  test("cannot tell: a bucket read that fails for another reason", async () => {
    const result = await check({
      [settingsPath()]: settingsWith(8),
      [bucketPath()]: { status: 500, ok: false, body: {} },
    });
    expect(result.bucket).toBe("unknown");
    expect(checkExitCode(result)).toBe(CHECK_EXIT.unknown);
  });

  test("local state has no store to create: current, and only the bucket is read", async () => {
    const reader = stubReader(privateBucket());
    const result = await checkStateStore({
      reader,
      accountId: ACCOUNT,
      stateStore: { backend: "local" },
      expectedVersion: 8,
    });
    expect(result.store).toBe("current");
    expect(reader.calls.every((path) => path.includes("/r2/buckets/"))).toBe(true);
    expect(reader.calls.some((path) => path.includes("/workers/"))).toBe(false);
  });

  test("a store with its own name reads that Worker and keeps its own bucket", async () => {
    const result = await check(
      {
        [settingsPath("acme-state")]: settingsWith(8),
        ...privateBucket("acme-state-exports"),
      },
      { backend: "cloudflare", workerName: "acme-state" },
    );
    expect(result).toMatchObject({ store: "current", bucketName: "acme-state-exports" });
  });

  test("a public bucket (r2.dev on, or a custom domain) reads as public, exits cannot-tell", async () => {
    const worker = { [settingsPath()]: settingsWith(8) };
    const bucket = (managed, custom) => ({
      [bucketPath()]: ok({}),
      [`${bucketPath()}/domains/managed`]: managed,
      [`${bucketPath()}/domains/custom`]: custom,
    });
    const cases = [
      [ok({ enabled: true }), ok({ domains: [] })],
      [ok({ enabled: false }), ok({ domains: [{ domain: "x.example.com" }] })],
    ];
    for (const [managed, custom] of cases) {
      const result = await check({ ...worker, ...bucket(managed, custom) });
      expect(result.bucket).toBe("public");
      expect(checkExitCode(result)).toBe(CHECK_EXIT.unknown);
      expect(checkReport(result).join("\n")).toMatch(/^STOP: /m);
    }
    const malformed = await check({ ...worker, ...bucket(ok({}), ok({ domains: [] })) });
    expect(malformed.bucket).toBe("unknown");
    const refused = await check({
      ...worker,
      ...bucket({ status: 403, ok: false, body: {} }, ok({ domains: [] })),
    });
    expect(refused.bucket).toBe("unknown");
  });

  test("the exit codes are distinct, and zero only for current", () => {
    const codes = Object.values(CHECK_EXIT);
    expect(new Set(codes).size).toBe(codes.length);
    expect(CHECK_EXIT.current).toBe(0);
    expect(CHECK_EXIT.missing).not.toBe(0);
    expect(CHECK_EXIT.outdated).not.toBe(0);
    expect(CHECK_EXIT.unknown).not.toBe(0);
  });
});

describe("the read-only reader", () => {
  test("every request carries a time limit, and a hung request ends as an error", async () => {
    let seen;
    const reader = makeReader({
      token: "t".repeat(40),
      timeoutMs: 5,
      fetchImpl: (_url, init) => {
        seen = init;
        return new Promise((_resolve, reject) =>
          init.signal.addEventListener("abort", () => reject(init.signal.reason)),
        );
      },
    });
    await expect(reader.get("/accounts/x/r2/buckets/y")).rejects.toMatchObject({
      name: "TimeoutError",
    });
    expect(seen.signal).toBeInstanceOf(AbortSignal);
  });

  test("sends GET and nothing else, with the token only in the authorization header", async () => {
    const seen = [];
    const reader = makeReader({
      token: "t".repeat(40),
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
      },
    });
    expect(Object.keys(reader)).toEqual(["get"]);
    await reader.get("/accounts/x/workers/scripts/y/settings");
    expect(seen).toHaveLength(1);
    expect(seen[0].init.method).toBe("GET");
    expect(seen[0].init.body).toBeUndefined();
    expect(seen[0].url).not.toContain("tttt");
  });
});

describe("what bootstrap would do", () => {
  const result = (store, bucket, extra = {}) => ({
    store,
    bucket,
    workerName: "alchemy-state-store",
    bucketName: BUCKET,
    expected: 8,
    ...extra,
  });

  test("creates the missing store and the missing bucket, and says the bucket is outside any stack", () => {
    const steps = bootstrapPlan(result("missing", "missing"), STORE);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatch(/create the Alchemy state store/);
    expect(steps[1]).toMatch(new RegExp(`${BUCKET}.*alchemy destroy`));
  });

  test("upgrades an outdated store and keeps its state", () => {
    const steps = bootstrapPlan(result("outdated", "present", { observed: 7 }), STORE);
    expect(steps).toEqual([expect.stringMatching(/upgrade.*7 to 8.*state is kept/)]);
  });

  test("has nothing to do for a current store with its bucket", () => {
    expect(bootstrapPlan(result("current", "present"), STORE)).toEqual([]);
  });

  test("local state makes only the bucket", () => {
    const steps = bootstrapPlan(result("current", "missing"), { backend: "local" });
    expect(steps).toEqual([expect.stringMatching(/create the R2 bucket/)]);
  });
});

describe("how Alchemy is started", () => {
  const base = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" };

  test("plan and read carry CI=true, whatever the caller had, and never name bootstrap", () => {
    for (const ci of [undefined, "", "false", "0", "true"]) {
      const env = ci === undefined ? base : { ...base, CI: ci };
      for (const kind of ["plan", "read"]) {
        const invocation = alchemyInvocation(kind, { env, args: ["x/prod"] });
        expect(invocation.env.CI).toBe("true");
        expect(invocation.args).not.toContain("bootstrap");
        expect(invocation.args).not.toContain("--yes");
      }
    }
  });

  test("deploy carries CI=true and refuses unless the store was just checked as current", () => {
    for (const state of [undefined, "unchecked", "missing", "outdated", "unknown"]) {
      expect(() => alchemyInvocation("deploy", { env: base, storeState: state })).toThrow(
        /refusing/,
      );
    }
    const invocation = alchemyInvocation("deploy", { env: base, storeState: "current" });
    expect(invocation.env.CI).toBe("true");
    expect(invocation.args).not.toContain("bootstrap");
  });

  test("dev uses local state and cannot reach an account", () => {
    const secrets = {
      ...base,
      CLOUDFLARE_API_TOKEN: "t".repeat(40),
      CLOUDFLARE_API_KEY: "k",
      ALCHEMY_PROFILE: "work",
      ALCHEMY_STAGE: "prod",
      KIT_LOGIN_METHOD_ID: "x",
      HOME: "/home/me",
    };
    // It needs no store check: it never reads the store.
    const invocation = alchemyInvocation("dev", { env: secrets });
    expect(invocation.args.slice(0, 3)).toEqual(["exec", "alchemy", "dev"]);
    expect(invocation.args).toContain("--stage");
    expect(invocation.args[invocation.args.indexOf("--stage") + 1]).toBe(LOCAL_STAGE);
    // `.env` is replaced by an empty file, so no credential comes in through it either.
    expect(invocation.args[invocation.args.indexOf("--env-file") + 1]).toBe("/dev/null");
    expect(invocation.env.CI).toBe("true");
    for (const name of Object.keys(invocation.env)) {
      expect(name).not.toMatch(/^(?:CLOUDFLARE_|ALCHEMY_|KIT_)/);
    }
    expect(invocation.env.HOME).toBe("/home/me");
    expect(invocation.args).not.toContain("--yes");
    expect(invocation.args).not.toContain("bootstrap");
  });

  test("the stage is checked and always passed with --stage; ALCHEMY_STAGE never reaches Alchemy", () => {
    for (const kind of ["plan", "deploy"]) {
      const invocation = alchemyInvocation(kind, {
        env: { ...base, ALCHEMY_STAGE: "something" },
        storeState: "current",
      });
      expect(invocation.args[invocation.args.indexOf("--stage") + 1]).toBe("prod");
      expect(invocation.env.ALCHEMY_STAGE).toBeUndefined();
      const preview = alchemyInvocation(kind, { env: base, storeState: "current", stage: "pr-12" });
      expect(preview.args[preview.args.indexOf("--stage") + 1]).toBe("pr-12");
      for (const stage of [
        "pr-01",
        "pr-0",
        "PR-1",
        "pr-1\n",
        "pr-1 ",
        "live_me",
        "",
        "production",
        "pr-1/x",
      ]) {
        expect(() => alchemyInvocation(kind, { env: base, storeState: "current", stage })).toThrow(
          /refusing/,
        );
      }
    }
  });

  test("callers cannot add --yes, --adopt, --stage or --force through args", () => {
    for (const arg of ["--yes", "-y", "--adopt", "--stage", "--stage=prod", "--force"]) {
      expect(() =>
        alchemyInvocation("deploy", { env: base, storeState: "current", args: [arg] }),
      ).toThrow(/refusing/);
    }
  });

  test("--yes appears only on deploy", () => {
    const withYes = ["plan", "read", "deploy", "dev"].filter((kind) =>
      alchemyInvocation(kind, { env: base, storeState: "current" }).args.includes("--yes"),
    );
    expect(withYes).toEqual(["deploy"]);
  });

  test("bootstrap is the only kind that names it, and it refuses when CI is set", () => {
    const named = ["plan", "read", "deploy", "dev", "bootstrap"].filter((kind) =>
      alchemyInvocation(kind, { env: base, storeState: "current" }).args.includes("bootstrap"),
    );
    expect(named).toEqual(["bootstrap"]);
    for (const ci of ["true", "1", "false", "yes"]) {
      expect(() => alchemyInvocation("bootstrap", { env: { ...base, CI: ci } })).toThrow(/CI set/);
    }
    const run = alchemyInvocation("bootstrap", { env: { ...base, CI: "" } });
    expect("CI" in run.env).toBe(false);
  });

  test("options that move Alchemy off the checked store or environment are refused for every kind", () => {
    const refused = [
      ["--env-file", "ci-off.env"],
      ["--env-file=ci-off.env"],
      ["--profile", "other"],
      ["--profile=other"],
      ["--config", "other.ts"],
      ["--config=other.ts"],
      ["-c", "other.ts"],
      ["--adopt"],
    ];
    for (const kind of ["plan", "read", "deploy", "dev"]) {
      for (const extra of refused) {
        expect(() =>
          alchemyInvocation(kind, { env: base, args: ["x/prod", ...extra], storeState: "current" }),
        ).toThrow(/refusing/);
      }
    }
    expect(() => alchemyInvocation("bootstrap", { env: base, args: ["--env-file", "f"] })).toThrow(
      /refusing/,
    );
  });

  test("--yes and -y in a caller's arguments are refused without a token from confirmStoreCurrent", async () => {
    for (const kind of ["plan", "read", "deploy", "dev"]) {
      for (const yes of ["--yes", "-y", "--yes=true"]) {
        for (const storeChecked of [undefined, true, { checkedCurrent: true }, "yes", null]) {
          expect(() =>
            alchemyInvocation(kind, {
              env: base,
              args: [yes],
              storeState: "current",
              storeChecked,
            }),
          ).toThrow(/refusing/);
        }
      }
    }
  });

  test("a token issued after a current check lets --yes through; no other check issues one", async () => {
    const current = {
      reader: stubReader({ [settingsPath()]: settingsWith(8), ...privateBucket() }),
      accountId: ACCOUNT,
      stateStore: STORE,
      expectedVersion: 8,
    };
    const storeChecked = await confirmStoreCurrent(current);
    const invocation = alchemyInvocation("plan", { env: base, args: ["-y"], storeChecked });
    expect(invocation.args).toContain("-y");
    expect(invocation.env.CI).toBe("true");

    const outdated = {
      ...current,
      reader: stubReader({ [settingsPath()]: settingsWith(7), ...privateBucket() }),
    };
    await expect(confirmStoreCurrent(outdated)).rejects.toThrow(/outdated/);
    const missing = {
      ...current,
      reader: stubReader({ [settingsPath()]: notFound(10007), ...privateBucket() }),
    };
    await expect(confirmStoreCurrent(missing)).rejects.toThrow(/missing/);
    const refused = {
      ...current,
      reader: stubReader({
        [settingsPath()]: { status: 403, ok: false, body: {} },
        ...privateBucket(),
      }),
    };
    await expect(confirmStoreCurrent(refused)).rejects.toThrow(/unknown/);
  });

  test("the caller's environment is never changed, and an unknown kind is refused", () => {
    const env = { ...base };
    alchemyInvocation("plan", { env });
    expect(env).toEqual(base);
    expect(() => alchemyInvocation("destroy", { env })).toThrow(/unknown/);
  });
});

describe("no path other than state:bootstrap can create the store", () => {
  // Source with its comment lines dropped: comments may name the bootstrap, code may not.
  const read = (path) =>
    readFileSync(new URL(path, import.meta.url), "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join("\n");
  const scripts = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  ).scripts;

  test("package scripts: only state:bootstrap runs the bootstrap command", () => {
    const reaching = Object.entries(scripts)
      .filter(([, command]) => /bootstrap/.test(command))
      .map(([name]) => name);
    expect(reaching).toEqual(["state:bootstrap"]);
  });

  test("dev: the dev scripts reach Alchemy only through the local-state invocation", () => {
    // `alchemy dev` upgrades or creates the store even with CI set (alchemy/src/Cli/exec.ts:78), so
    // it is started only with local state and no credentials (tested above).
    for (const name of ["dev", "dev:cloudflare"]) {
      expect(scripts[name], name).not.toMatch(/alchemy|state-bootstrap|deploy\.mjs/);
    }
    // The dev script is the one file that starts it, through alchemyInvocation("dev").
    const dev = read("dev.mjs");
    expect(dev.match(/alchemyInvocation\("([a-z]+)"/g)).toEqual(['alchemyInvocation("dev"']);
    expect(dev).not.toMatch(/["']exec["']\s*,\s*["']alchemy["']/);
  });

  test("plan and deploy reach Alchemy only through alchemyInvocation, never the bootstrap kind", () => {
    const deploy = read("deploy.mjs");
    expect(deploy).not.toMatch(/state-bootstrap/);
    expect(deploy).not.toMatch(/["']bootstrap["']/);
    // No hand-written Alchemy command line: every start goes through alchemyInvocation.
    expect(deploy).not.toMatch(/["']exec["']\s*,\s*["']alchemy["']/);
    const kinds = [...deploy.matchAll(/\balchemy\(\s*"([a-z]+)"/g)].map((match) => match[1]);
    expect(kinds.length).toBeGreaterThan(0);
    for (const kind of kinds) expect(["plan", "read", "deploy"]).toContain(kind);
    expect(deploy.match(/alchemyInvocation\("([a-z]+)"/g)).toEqual(['alchemyInvocation("read"']);
    // `infra:plan` runs the plan path and the packaged deploy path is guarded by the same check.
    expect(scripts["infra:plan"]).toMatch(/deploy\.mjs plan/);
    expect(deploy).toMatch(/storeCheck\.store !== "current"/);
  });

  test("check starts no process at all, and cannot reach the bootstrap module", () => {
    const source = read("state-check.mjs");
    expect(source).not.toMatch(/child_process|spawn|exec\(/);
    expect(source).not.toMatch(/state-bootstrap/);
    expect(source).toMatch(/process\.env\.CI = "true"/);
    expect(source).not.toMatch(/method:\s*["'](?:POST|PUT|PATCH|DELETE)/i);
  });
});
