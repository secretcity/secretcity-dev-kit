import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { makeFakeBucket } from "./fake-bucket.mjs";
import { main } from "./state-bootstrap.mjs";
import { STATE_STORE_VERSION_BINDING } from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "t".repeat(40);
const SERVICE = "id: demo-app\nrepository: acme/demo-app\n";
const ORIGIN = "git@github.com:acme/demo-app.git";
const env = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" };

const json = (status, body) => new Response(JSON.stringify(body), { status });
const storeAt = (version) =>
  json(200, {
    success: true,
    result: { bindings: [{ name: STATE_STORE_VERSION_BINDING, text: String(version) }] },
  });

/**
 * A stubbed account. `state` holds what exists; the bucket POST and the Alchemy bootstrap change
 * it, as the real ones would, so the second read sees the result.
 */
function stubAccount({ store, bucket }) {
  const state = { store, bucket };
  const requests = [];
  const alchemyRuns = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const path = String(url).replace("https://api.cloudflare.com/client/v4", "");
    requests.push({ method, path, body: init.body });
    if (method === "POST" && path === `/accounts/${ACCOUNT}/r2/buckets`) {
      state.bucket = true;
      return json(200, { success: true, result: {} });
    }
    if (method === "GET" && path.includes("/workers/scripts/")) {
      return state.store === undefined
        ? json(404, { success: false, errors: [{ code: 10007 }] })
        : storeAt(state.store);
    }
    if (method === "GET" && path.includes("/domains/managed"))
      return json(200, { success: true, result: { enabled: false } });
    if (method === "GET" && path.includes("/domains/custom"))
      return json(200, { success: true, result: { domains: [] } });
    if (method === "GET" && path.includes("/r2/buckets/")) {
      return state.bucket
        ? json(200, { success: true, result: {} })
        : json(404, { success: false, errors: [{ code: 10006 }] });
    }
    throw new Error(`unexpected request: ${method} ${path}`);
  };
  const runAlchemy = async (invocation) => {
    alchemyRuns.push(invocation);
    state.store = 8;
    return 0;
  };
  // The retained bucket's own objects (the repository record), through the S3 client's interface.
  const records = makeFakeBucket();
  return { state, requests, alchemyRuns, fetchImpl, runAlchemy, records };
}

async function run(account, overrides = {}) {
  const out = [];
  const err = [];
  const questions = [];
  const code = await main({
    env,
    fetchImpl: account.fetchImpl,
    readText: (path) => (path.endsWith("service.yaml") ? SERVICE : undefined),
    expectedVersion: 8,
    isInteractive: true,
    ask: async (question) => {
      questions.push(question);
      return "yes";
    },
    runAlchemy: account.runAlchemy,
    bucketFor: async () => account.records,
    readOrigin: () => ORIGIN,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    base: "/repo/",
    ...overrides,
  });
  return { code, out, err, questions };
}

const writes = (account) => account.requests.filter((request) => request.method !== "GET");

describe("vp run state:bootstrap refuses", () => {
  test("when CI is set, whatever its value, before it reads or changes anything", async () => {
    for (const ci of ["true", "1", "false", "yes"]) {
      const account = stubAccount({ store: undefined, bucket: false });
      const { code, err, questions } = await run(account, { env: { ...env, CI: ci } });
      expect(code).toBe(1);
      expect(err.join("\n")).toMatch(/CI variable is set/);
      expect(account.requests).toEqual([]);
      expect(account.alchemyRuns).toEqual([]);
      expect(questions).toEqual([]);
    }
  });

  test("without a terminal, before it reads or changes anything", async () => {
    const account = stubAccount({ store: undefined, bucket: false });
    const { code, err } = await run(account, { isInteractive: false });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/person at a terminal/);
    expect(account.requests).toEqual([]);
    expect(account.alchemyRuns).toEqual([]);
  });

  test("when the answer is anything but yes: it reads, prints the plan, and changes nothing", async () => {
    for (const answer of ["", "y", "YES", "no", "yes please", " "]) {
      const account = stubAccount({ store: undefined, bucket: false });
      const { code, out, err } = await run(account, { ask: async () => answer });
      expect(code).toBe(1);
      expect(err.join("\n")).toMatch(/nothing changed/);
      expect(out.join("\n")).toMatch(/This will/);
      expect(writes(account)).toEqual([]);
      expect(account.alchemyRuns).toEqual([]);
    }
  });

  test("when the state cannot be told: it creates nothing, and does not even ask", async () => {
    const account = stubAccount({ store: undefined, bucket: false });
    const refusing = async (url, init) => {
      if (String(url).includes("/workers/scripts/"))
        return json(403, { success: false, errors: [] });
      return account.fetchImpl(url, init);
    };
    const { code, questions } = await run(account, { fetchImpl: refusing });
    expect(code).toBe(1);
    expect(questions).toEqual([]);
    expect(account.alchemyRuns).toEqual([]);
    expect(writes(account)).toEqual([]);
  });

  test("when credentials are missing, without naming a value", async () => {
    const account = stubAccount({ store: undefined, bucket: false });
    const { code, err } = await run(account, { env: { PATH: "/usr/bin" } });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/CLOUDFLARE_API_TOKEN is not set/);
    expect(account.requests).toEqual([]);
  });

  test("when the export bucket is public, before it asks", async () => {
    const account = stubAccount({ store: 8, bucket: true });
    const publicBucket = async (url, init) =>
      String(url).includes("/domains/managed")
        ? json(200, { success: true, result: { enabled: true } })
        : account.fetchImpl(url, init);
    const { code, questions, err } = await run(account, { fetchImpl: publicBucket });
    expect(code).toBe(1);
    expect(questions).toEqual([]);
    expect(err.join("\n")).toMatch(/STOP/);
  });

  test("on a network failure: a STOP line and exit 1, never an exception, and nothing is created", async () => {
    for (const failAt of ["first-read", "settings", "bucket-post"]) {
      const account = stubAccount({
        store: failAt === "bucket-post" ? 8 : undefined,
        bucket: false,
      });
      const failing = async (url, init = {}) => {
        const timeout = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });
        if (failAt === "first-read" && String(url).includes("/r2/buckets/")) throw timeout();
        if (failAt === "settings" && String(url).includes("/workers/scripts/")) throw timeout();
        if (failAt === "bucket-post" && init.method === "POST") throw timeout();
        return account.fetchImpl(url, init);
      };
      const { code, err } = await run(account, { fetchImpl: failing });
      expect(code, failAt).toBe(1);
      expect(err.join("\n"), failAt).toMatch(/STOP/);
      if (failAt !== "bucket-post") expect(account.alchemyRuns, failAt).toEqual([]);
    }
  });

  test("when given arguments", async () => {
    const account = stubAccount({ store: undefined, bucket: false });
    const { code } = await run(account, { argv: ["--yes"] });
    expect(code).toBe(1);
    expect(account.requests).toEqual([]);
  });
});

describe("vp run state:bootstrap, after a typed yes", () => {
  test("a new account: starts Alchemy's bootstrap without CI, then creates the bucket through the API", async () => {
    const account = stubAccount({ store: undefined, bucket: false });
    const { code, out, questions } = await run(account);
    expect(code).toBe(0);
    expect(questions).toHaveLength(1);

    expect(account.alchemyRuns).toHaveLength(1);
    const [invocation] = account.alchemyRuns;
    expect(invocation.args).toEqual(["exec", "alchemy", "state", "bootstrap"]);
    expect("CI" in invocation.env).toBe(false);
    // The credentials travel in the environment, never on the command line.
    expect(invocation.args.join(" ")).not.toContain(TOKEN);

    const posts = writes(account);
    expect(posts).toEqual([
      {
        method: "POST",
        path: `/accounts/${ACCOUNT}/r2/buckets`,
        body: JSON.stringify({ name: "alchemy-state-store-exports" }),
      },
    ]);
    expect(out.join("\n")).toContain("DONE");
    expect(out.join("\n")).not.toContain(TOKEN);
  });

  test("an outdated store is upgraded by the same command, and its bucket is left alone", async () => {
    const account = stubAccount({ store: 7, bucket: true });
    const { code, out } = await run(account);
    expect(code).toBe(0);
    expect(account.alchemyRuns).toHaveLength(1);
    expect(writes(account)).toEqual([]);
    expect(out.join("\n")).toMatch(/upgrade the Alchemy state store.*7 to 8/);
  });

  test("a current store with only the bucket missing starts no Alchemy at all", async () => {
    const account = stubAccount({ store: 8, bucket: false });
    const { code } = await run(account);
    expect(code).toBe(0);
    expect(account.alchemyRuns).toEqual([]);
    expect(writes(account)).toHaveLength(1);
  });

  const recorded = (repository = "acme/demo-app", remote = "https://github.com/acme/demo-app") =>
    JSON.stringify({ v: 1, stack: "demo-app", repository, remote });

  test("everything in place, repository recorded: says so, asks nothing, changes nothing", async () => {
    const account = stubAccount({ store: 8, bucket: true });
    await account.records.put("meta/repository/demo-app.json", recorded());
    const before = account.records.calls.length;
    const { code, questions, out } = await run(account);
    expect(code).toBe(0);
    expect(questions).toEqual([]);
    expect(account.alchemyRuns).toEqual([]);
    expect(writes(account)).toEqual([]);
    expect(account.records.calls.slice(before).filter((call) => call.op === "put")).toEqual([]);
    expect(out.join("\n")).toMatch(/nothing to do/);
  });

  test("store and bucket in place but no record: says what it will record, asks, records once", async () => {
    const account = stubAccount({ store: 8, bucket: true });
    const { code, questions, out } = await run(account);
    expect(code).toBe(0);
    expect(questions).toHaveLength(1);
    expect(out.join("\n")).toMatch(/record acme\/demo-app as the repository of demo-app/);
    expect(JSON.parse(account.records.objects.get("meta/repository/demo-app.json").body)).toEqual({
      v: 1,
      stack: "demo-app",
      repository: "acme/demo-app",
      // The https form of the origin, whichever form the clone uses.
      remote: "https://github.com/acme/demo-app",
    });
    expect(account.alchemyRuns).toEqual([]);
  });

  test("a record that names another repository stops before anything changes, and is never overwritten", async () => {
    const account = stubAccount({ store: undefined, bucket: true });
    await account.records.put(
      "meta/repository/demo-app.json",
      recorded("someone/else", "https://github.com/someone/else"),
    );
    const { code, err, questions } = await run(account);
    expect(code).toBe(1);
    expect(questions).toEqual([]);
    expect(err.join("\n")).toMatch(/never overwritten|already records/);
    expect(account.alchemyRuns).toEqual([]);
    expect(
      JSON.parse(account.records.objects.get("meta/repository/demo-app.json").body).repository,
    ).toBe("someone/else");
  });

  test("with no origin remote it stops: the repository cannot be recorded", async () => {
    const account = stubAccount({ store: 8, bucket: true });
    const { code, err } = await run(account, { readOrigin: () => undefined });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/no origin remote/);
    expect(account.records.objects.size).toBe(0);
  });

  test("a failed Alchemy bootstrap stops before the bucket is created", async () => {
    const account = stubAccount({ store: undefined, bucket: false });
    const { code } = await run(account, { runAlchemy: async () => 1 });
    expect(code).toBe(1);
    expect(writes(account)).toEqual([]);
  });

  test("a bucket that cannot be created stops with the permission to check", async () => {
    const account = stubAccount({ store: 8, bucket: false });
    const failing = async (url, init = {}) =>
      init.method === "POST"
        ? json(403, { success: false, errors: [] })
        : account.fetchImpl(url, init);
    const { code, err } = await run(account, { fetchImpl: failing });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/Workers R2 Storage: Edit/);
  });
});

describe("one repository record per stack", () => {
  const withReference = () => {
    const base = mkdtempSync(join(tmpdir(), "bootstrap-ref-"));
    mkdirSync(join(base, "apps/reference"), { recursive: true });
    writeFileSync(join(base, "apps/reference/alchemy.run.ts"), "export default {};\n");
    return base;
  };
  const record = (stack) =>
    JSON.stringify({
      v: 1,
      stack,
      repository: "acme/demo-app",
      remote: "https://github.com/acme/demo-app",
    });

  test("a clone with the reference site records both stacks, each under its own key", async () => {
    const base = withReference();
    const account = stubAccount({ store: 8, bucket: true });
    const { code, out } = await run(account, { base: `${base}/` });
    rmSync(base, { recursive: true, force: true });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/repository of demo-app and secretcity-dev-kit-reference/);
    expect([...account.records.objects.keys()].sort()).toEqual([
      "meta/repository/demo-app.json",
      "meta/repository/secretcity-dev-kit-reference.json",
    ]);
    expect(
      JSON.parse(
        account.records.objects.get("meta/repository/secretcity-dev-kit-reference.json").body,
      ).stack,
    ).toBe("secretcity-dev-kit-reference");
  });

  test("with the app recorded and the reference not, only the reference is recorded", async () => {
    const base = withReference();
    const account = stubAccount({ store: 8, bucket: true });
    await account.records.put("meta/repository/demo-app.json", record("demo-app"));
    const { code } = await run(account, { base: `${base}/` });
    rmSync(base, { recursive: true, force: true });
    expect(code).toBe(0);
    expect(account.records.objects.has("meta/repository/secretcity-dev-kit-reference.json")).toBe(
      true,
    );
  });

  test("a reference record for another repository stops it, and is not overwritten", async () => {
    const base = withReference();
    const account = stubAccount({ store: 8, bucket: true });
    await account.records.put("meta/repository/demo-app.json", record("demo-app"));
    await account.records.put(
      "meta/repository/secretcity-dev-kit-reference.json",
      JSON.stringify({
        v: 1,
        stack: "secretcity-dev-kit-reference",
        repository: "x/y",
        remote: "https://github.com/x/y",
      }),
    );
    const { code } = await run(account, { base: `${base}/` });
    rmSync(base, { recursive: true, force: true });
    expect(code).toBe(1);
    expect(
      JSON.parse(
        account.records.objects.get("meta/repository/secretcity-dev-kit-reference.json").body,
      ).repository,
    ).toBe("x/y");
  });
});
