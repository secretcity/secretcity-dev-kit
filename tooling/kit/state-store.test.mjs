import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  CHECK_EXIT,
  STATE_STORE_VERSION_BINDING,
  alchemyInvocation,
  assertStoreChecked,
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
  afterEach(() => vi.useRealTimers());
  const base = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" };
  const OTHER_ACCOUNT = "fedcba9876543210fedcba9876543210";
  const currentReader = () => stubReader({ [settingsPath()]: settingsWith(8), ...privateBucket() });
  const issue = (extra = {}) =>
    confirmStoreCurrent({
      reader: currentReader(),
      accountId: ACCOUNT,
      stateStore: STORE,
      expectedVersion: 8,
      ...extra,
    });
  const deployWith = (storeChecked, extra = {}) =>
    alchemyInvocation("deploy", { env: base, stateStore: STORE, storeChecked, ...extra });

  test("plan and read carry CI=true, whatever the caller had, and never name bootstrap or --yes", () => {
    for (const ci of [undefined, "", "false", "0", "true"]) {
      const env = ci === undefined ? base : { ...base, CI: ci };
      const plan = alchemyInvocation("plan", { env });
      const read = alchemyInvocation("read", { env, statePath: "app/prod", recursive: true });
      for (const invocation of [plan, read]) {
        expect(invocation.env.CI).toBe("true");
        expect(invocation.args).not.toContain("bootstrap");
        expect(invocation.args).not.toContain("--yes");
      }
    }
  });

  test("read takes a state path, a log level and --recursive, never positional arguments", () => {
    const invocation = alchemyInvocation("read", {
      env: base,
      statePath: "my-app/prod/output",
      logLevel: "error",
    });
    expect(invocation.args).toEqual([
      "exec",
      "alchemy",
      "state",
      "read",
      "my-app/prod/output",
      "--log-level",
      "error",
    ]);
    for (const statePath of [undefined, "", "../x/prod", "app/dev", "app/prod/extra", "-x/prod"]) {
      expect(() => alchemyInvocation("read", { env: base, statePath })).toThrow(/refusing/);
    }
    expect(() =>
      alchemyInvocation("read", { env: base, statePath: "a/prod", logLevel: "x" }),
    ).toThrow(/refusing/);
    expect(() =>
      alchemyInvocation("read", { env: base, statePath: "a/prod", args: ["x/prod"] }),
    ).toThrow(/refusing/);
  });

  test("caller arguments are an allowlist: only --stage prod|pr-N and --yes", async () => {
    const token = await issue();
    const allowed = alchemyInvocation("plan", { env: base, args: ["--stage", "prod"] });
    expect(allowed.args).toEqual(["exec", "alchemy", "plan", "--stage", "prod"]);
    expect(alchemyInvocation("plan", { env: base, args: ["--stage=prod"] }).args).toContain("prod");
    const refused = [
      ["other.run.ts"],
      ["x/prod"],
      ["-yc", "other.run.ts"],
      ["-y"],
      ["-c", "other.run.ts"],
      ["--config=other.ts"],
      ["--env-file", "f"],
      ["--env-file=f"],
      ["--profile", "p"],
      ["--adopt"],
      ["--force"],
      ["--yes=true"],
      ["--stage"],
      ["--stage", "dev"],
      ["--stage", "prod-x"],
      ["--stage", "pr-0"],
      ["--stage", "pr-01"],
      ["--stage", "pr-1\n"],
      ["--stage", "prod\nother"],
      ["--stage=--env-file"],
      ["--stage", "prod", "--stage", "pr-1"],
    ];
    for (const kind of ["plan", "deploy"]) {
      for (const args of refused) {
        expect(
          () =>
            alchemyInvocation(kind, { env: base, stateStore: STORE, storeChecked: token, args }),
          `${kind} ${args.join(" ")}`,
        ).toThrow(/refusing/);
      }
    }
  });

  test("a stage of pr-<n> is allowed and goes into the command line once", async () => {
    const token = await issue({ stage: "pr-12" });
    const invocation = deployWith(token, { args: ["--stage", "pr-12"] });
    expect(invocation.args).toEqual(["exec", "alchemy", "deploy", "--stage", "pr-12", "--yes"]);
  });

  test("every --yes needs a token, the one the deploy kind adds included", async () => {
    for (const storeChecked of [undefined, null, true, "current", { checkedCurrent: true }, {}]) {
      expect(() => deployWith(storeChecked)).toThrow(/refusing/);
      expect(() =>
        alchemyInvocation("plan", { env: base, stateStore: STORE, args: ["--yes"], storeChecked }),
      ).toThrow(/refusing/);
    }
    const token = await issue();
    const deploy = deployWith(token);
    expect(deploy.args).toEqual(["exec", "alchemy", "deploy", "--stage", "prod", "--yes"]);
    expect(deploy.env.CI).toBe("true");
    // The caller's own --yes is the same --yes, not a second one.
    expect(
      deployWith(token, { args: ["--yes"] }).args.filter((arg) => arg === "--yes"),
    ).toHaveLength(1);
    // dev mode is refused even with a real token: local dev has its own invocation (local-dev.mjs).
    expect(() =>
      alchemyInvocation("dev", { env: base, stateStore: STORE, storeChecked: token }),
    ).toThrow(/Alchemy dev mode is not built here; `vp run dev` builds its own command/);
    expect(() => alchemyInvocation("dev", { env: base })).toThrow(/dev mode is not built here/);
    expect(
      alchemyInvocation("plan", {
        env: base,
        stateStore: STORE,
        storeChecked: token,
        args: ["--yes"],
      }).args,
    ).toContain("--yes");
  });

  test("a token is bound to its account, its store and its stage, and lasts ten minutes", async () => {
    // The clock is the test runner's, not an option of alchemyInvocation.
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const token = await issue();
    vi.setSystemTime(1_000_000 + 60_000);
    const ok = (extra = {}) => deployWith(token, extra);
    expect(() => ok()).not.toThrow();
    expect(() => ok({ env: { ...base, CLOUDFLARE_ACCOUNT_ID: OTHER_ACCOUNT } })).toThrow(/account/);
    expect(() => ok({ stateStore: { backend: "cloudflare", workerName: "acme-state" } })).toThrow(
      /store/,
    );
    expect(() => ok({ stateStore: { backend: "local" } })).toThrow(/store/);
    expect(() => ok({ stateStore: undefined })).toThrow(/stateStore/);
    expect(() => ok({ args: ["--stage", "pr-3"] })).toThrow(/stage/);
    vi.setSystemTime(1_000_000 + 10 * 60_000);
    expect(() => deployWith(token)).not.toThrow();
    vi.setSystemTime(1_000_000 + 10 * 60_000 + 1);
    expect(() => deployWith(token)).toThrow(/ten minutes/);
    vi.setSystemTime(1_000_000 - 1);
    expect(() => deployWith(token)).toThrow(/ten minutes/);
  });

  test("confirmStoreCurrent has no clock option: its issue time is the real clock, whatever a caller passes", async () => {
    // A caller that tries to back-date or post-date a token gets a token issued now.
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    const backdated = await issue({ now: 5_000_000 - 60 * 60 * 1000 });
    const postdated = await issue({ now: 5_000_000 + 60 * 60 * 1000 });
    expect(() => deployWith(backdated)).not.toThrow();
    expect(() => deployWith(postdated)).not.toThrow();
    // Ten minutes and a millisecond later, both are expired, so neither option extended anything.
    vi.setSystemTime(5_000_000 + 10 * 60_000 + 1);
    expect(() => deployWith(backdated)).toThrow(/ten minutes/);
    expect(() => deployWith(postdated)).toThrow(/ten minutes/);
    vi.useRealTimers();
  });

  test("assertStoreChecked takes the same token, bound the same way, and refuses an old or a made-up one", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(7_000_000);
    const token = await issue();
    const where = { env: base, stateStore: STORE };
    expect(() => assertStoreChecked(token, where)).not.toThrow();
    expect(() => assertStoreChecked({}, where)).toThrow(/refusing/);
    expect(() => assertStoreChecked(undefined, where)).toThrow(/refusing/);
    expect(() => assertStoreChecked(token, { ...where, stage: "pr-3" })).toThrow(/stage/);
    expect(() =>
      assertStoreChecked(token, {
        ...where,
        env: { ...base, CLOUDFLARE_ACCOUNT_ID: OTHER_ACCOUNT },
      }),
    ).toThrow(/account/);
    vi.setSystemTime(7_000_000 + 10 * 60_000 + 1);
    expect(() => assertStoreChecked(token, where)).toThrow(/ten minutes/);
    vi.useRealTimers();
  });

  test("a token for the default store does not open a store of its own, nor the reverse", async () => {
    const own = { backend: "cloudflare", workerName: "acme-state" };
    const token = await confirmStoreCurrent({
      reader: stubReader({
        [settingsPath("acme-state")]: settingsWith(8),
        ...privateBucket("acme-state-exports"),
      }),
      accountId: ACCOUNT,
      stateStore: own,
      expectedVersion: 8,
    });
    expect(() => deployWith(token, { stateStore: own })).not.toThrow();
    expect(() => deployWith(token)).toThrow(/store/);
  });

  test("bootstrap is the only kind that names it, takes no arguments, and refuses when CI is set", () => {
    const named = ["plan", "read", "bootstrap"].filter((kind) =>
      alchemyInvocation(kind, { env: base, statePath: "a/prod" }).args.includes("bootstrap"),
    );
    expect(named).toEqual(["bootstrap"]);
    for (const ci of ["true", "1", "false", "yes"]) {
      expect(() => alchemyInvocation("bootstrap", { env: { ...base, CI: ci } })).toThrow(/CI set/);
    }
    expect(() => alchemyInvocation("bootstrap", { env: base, args: ["--stage", "prod"] })).toThrow(
      /refusing/,
    );
    const run = alchemyInvocation("bootstrap", { env: { ...base, CI: "" } });
    expect("CI" in run.env).toBe(false);
  });

  test("the caller's environment is never changed, and an unknown kind is refused", () => {
    const env = { ...base };
    alchemyInvocation("plan", { env });
    expect(env).toEqual(base);
    expect(() => alchemyInvocation("nuke", { env })).toThrow(/unknown/);
  });

  test("a missing, outdated or unreadable store issues no token", async () => {
    const answers = [notFound(10007), settingsWith(7), { status: 403, ok: false, body: {} }];
    for (const answer of answers) {
      await expect(
        issue({ reader: stubReader({ [settingsPath()]: answer, ...privateBucket() }) }),
      ).rejects.toThrow();
    }
    await expect(issue({ stage: "dev" })).rejects.toThrow(/stage/);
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

  test("dev: the local dev scripts never start Alchemy, so they cannot create or upgrade a store", () => {
    // `alchemy dev` would: it upgrades or creates the store even with CI set (alchemy/src/Cli/exec.ts:78).
    // The dev kind of alchemyInvocation refuses outright (tested above).
    for (const name of ["dev", "dev:cloudflare"]) {
      expect(scripts[name], name).not.toMatch(/alchemy|state-bootstrap|deploy\.mjs/);
    }
    // Local dev builds its own credential-free command (local-dev.test.mjs); it never calls this one.
    expect(read("dev.mjs")).not.toContain("alchemyInvocation");
  });

  test("the old deploy script starts no Alchemy and no apply: it prints the two-step path", () => {
    const deploy = read("deploy.mjs");
    expect(deploy).not.toMatch(/state-bootstrap/);
    expect(deploy).not.toMatch(/["']bootstrap["']/);
    expect(deploy).not.toMatch(/["']exec["']\s*,\s*["']alchemy["']/);
    expect(deploy).not.toMatch(/child_process|spawn/);
    expect(deploy).not.toMatch(/\balchemy\(\s*"/);
    // The guarded commands are the only scripts that plan or apply the stack.
    expect(scripts["infra:plan"]).toMatch(/infra\.mjs plan/);
    expect(scripts["infra:apply"]).toMatch(/infra\.mjs apply/);
    expect(scripts["infra:drift"]).toMatch(/infra\.mjs drift/);
    expect(scripts["infra:unlock"]).toMatch(/infra\.mjs unlock/);
    expect(scripts["infra:deploy"]).toMatch(/deploy\.mjs/);
    expect(scripts.deploy).toBe("vp run infra:deploy");
  });

  test("check starts no process at all, and cannot reach the bootstrap module", () => {
    const source = read("state-check.mjs");
    expect(source).not.toMatch(/child_process|spawn|exec\(/);
    expect(source).not.toMatch(/state-bootstrap/);
    expect(source).toMatch(/process\.env\.CI = "true"/);
    expect(source).not.toMatch(/method:\s*["'](?:POST|PUT|PATCH|DELETE)/i);
  });
});

describe("the environment an Alchemy child gets", () => {
  const shell = {
    PATH: "/usr/bin",
    ALCHEMY_DEV: "true",
    ALCHEMY_STAGE: "local",
    ALCHEMY_PROFILE: "work",
    ALCHEMY_STATE_STORE_URL: "https://example.invalid",
    ALCHEMY_TELEMETRY_DISABLED: "1",
    ALCHEMY_NO_TUI: "1",
    ALCHEMY_PLAIN: "1",
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  };

  test("plan and state read keep only the output and telemetry ALCHEMY_ variables", () => {
    const plan = alchemyInvocation("plan", { env: shell });
    const read = alchemyInvocation("read", { env: shell, statePath: "my-app/prod" });
    for (const { env } of [plan, read]) {
      expect(Object.keys(env).filter((name) => name.startsWith("ALCHEMY_"))).toEqual([
        "ALCHEMY_TELEMETRY_DISABLED",
        "ALCHEMY_NO_TUI",
        "ALCHEMY_PLAIN",
      ]);
      expect(env.CLOUDFLARE_ACCOUNT_ID).toBe(ACCOUNT);
    }
  });

  test("bootstrap gets the same environment", () => {
    const { env } = alchemyInvocation("bootstrap", { env: shell });
    expect(env.ALCHEMY_DEV).toBeUndefined();
    expect(env.ALCHEMY_PROFILE).toBeUndefined();
    expect(env.ALCHEMY_PLAIN).toBe("1");
  });
});

describe("destroy, for the pull request Previews", () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, ALCHEMY_STAGE: "prod", PATH: "/usr/bin" };
  const tokenFor = (stage) =>
    confirmStoreCurrent({
      stage,
      reader: stubReader({ [settingsPath()]: settingsWith(8), ...privateBucket() }),
      accountId: ACCOUNT,
      stateStore: STORE,
      expectedVersion: 8,
    });

  test("builds `alchemy destroy --stage <stage> --yes` with CI=true and no ALCHEMY_* variable", async () => {
    const storeChecked = await tokenFor("pr-12");
    const invocation = alchemyInvocation("destroy", {
      env,
      stateStore: STORE,
      storeChecked,
      args: ["--stage", "pr-12"],
    });
    expect(invocation.args).toEqual(["exec", "alchemy", "destroy", "--stage", "pr-12", "--yes"]);
    expect(invocation.env.CI).toBe("true");
    expect(invocation.env.ALCHEMY_STAGE).toBeUndefined();
  });

  test("needs a store token, for the same stage", async () => {
    expect(() =>
      alchemyInvocation("destroy", { env, stateStore: STORE, args: ["--stage", "pr-12"] }),
    ).toThrow(/store/);
    const forAnother = await tokenFor("pr-13");
    expect(() =>
      alchemyInvocation("destroy", {
        env,
        stateStore: STORE,
        storeChecked: forAnother,
        args: ["--stage", "pr-12"],
      }),
    ).toThrow(/stage/);
  });

  test("still refuses a stage that is not prod or pr-<n>, and any other flag", async () => {
    const storeChecked = await tokenFor("pr-12");
    for (const args of [
      ["--stage", "dev"],
      ["--stage", "pr-12", "--adopt"],
      ["--stage", "PR-12"],
    ]) {
      expect(() =>
        alchemyInvocation("destroy", { env, stateStore: STORE, storeChecked, args }),
      ).toThrow(/refusing/);
    }
  });
});
