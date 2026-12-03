import { describe, expect, test } from "vite-plus/test";
import { main } from "./state-check.mjs";
import { CHECK_EXIT, STATE_STORE_VERSION_BINDING } from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "t".repeat(40);
const SERVICE = "id: demo-app\nalchemy: {}\n";
const env = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };

const json = (status, body) => new Response(JSON.stringify(body), { status });

/** A stubbed Cloudflare API: answers by path, records every request. */
function stubApi({ worker, bucket }) {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET" });
    if (String(url).includes("/workers/scripts/")) return worker.clone();
    if (String(url).includes("/r2/buckets/")) {
      // A present bucket also answers the two public-access reads, as a private one.
      if (bucket.status === 200 && String(url).includes("/domains/managed"))
        return json(200, { success: true, result: { enabled: false } });
      if (bucket.status === 200 && String(url).includes("/domains/custom"))
        return json(200, { success: true, result: { domains: [] } });
      return bucket.clone();
    }
    throw new Error(`unexpected request: ${url}`);
  };
  return { requests, fetchImpl };
}
const present = () => json(200, { success: true, result: {} });
const storeAt = (version) =>
  json(200, {
    success: true,
    result: { bindings: [{ name: STATE_STORE_VERSION_BINDING, text: String(version) }] },
  });
const absent = (code) => json(404, { success: false, errors: [{ code }] });

async function run(api, overrides = {}) {
  const lines = [];
  const errors = [];
  const code = await main({
    env,
    fetchImpl: api.fetchImpl,
    readText: (path) => (path.endsWith("service.yaml") ? SERVICE : undefined),
    expectedVersion: 8,
    out: (line) => lines.push(line),
    err: (line) => errors.push(line),
    base: "/repo/",
    ...overrides,
  });
  return { code, lines, errors };
}

describe("vp run state:check", () => {
  test("current exits 0 and says so", async () => {
    const api = stubApi({ worker: storeAt(8), bucket: present() });
    const { code, lines } = await run(api);
    expect(code).toBe(CHECK_EXIT.current);
    expect(lines[0]).toMatch(/^state-store: current/);
    expect(lines[1]).toBe("export-bucket: present (alchemy-state-store-exports)");
  });

  test("missing exits 10 and points at the person's command", async () => {
    const api = stubApi({ worker: absent(10007), bucket: absent(10006) });
    const { code, lines } = await run(api);
    expect(code).toBe(10);
    expect(lines[0]).toMatch(/^state-store: missing/);
    expect(lines[1]).toMatch(/^export-bucket: missing/);
    expect(lines.join("\n")).toMatch(/A person runs `vp run state:bootstrap`/);
  });

  test("outdated exits 11", async () => {
    const api = stubApi({ worker: storeAt(7), bucket: present() });
    const { code, lines } = await run(api);
    expect(code).toBe(11);
    expect(lines[0]).toMatch(/^state-store: outdated/);
  });

  test("cannot tell exits 20: a refused token, and missing credentials (no request is made)", async () => {
    const refused = stubApi({
      worker: json(403, { success: false, errors: [] }),
      bucket: present(),
    });
    expect((await run(refused)).code).toBe(20);

    const none = stubApi({ worker: present(), bucket: present() });
    const result = await run(none, { env: {} });
    expect(result.code).toBe(20);
    expect(none.requests).toEqual([]);
    expect(result.lines.join("\n")).not.toContain(TOKEN);
  });

  test("cannot tell exits 20 when the network fails, rather than throwing", async () => {
    const result = await run({
      requests: [],
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    expect(result.code).toBe(20);
  });

  test("only ever reads: every request is a GET, with no body", async () => {
    for (const worker of [storeAt(8), storeAt(7), absent(10007)]) {
      const api = stubApi({ worker, bucket: absent(10006) });
      await run(api);
      expect(api.requests.length).toBeGreaterThan(0);
      for (const request of api.requests) expect(request.method).toBe("GET");
    }
  });

  test("a public export bucket is a STOP and exits 20", async () => {
    for (const publicOn of ["managed", "custom"]) {
      const base = stubApi({ worker: storeAt(8), bucket: present() });
      const fetchImpl = async (url, init) => {
        if (String(url).includes("/domains/managed") && publicOn === "managed")
          return json(200, { success: true, result: { enabled: true } });
        if (String(url).includes("/domains/custom") && publicOn === "custom")
          return json(200, { success: true, result: { domains: [{ domain: "x.example.com" }] } });
        return base.fetchImpl(url, init);
      };
      const { code, lines } = await run({ requests: base.requests, fetchImpl });
      expect(code).toBe(20);
      expect(lines[1]).toMatch(/^export-bucket: public/);
      expect(lines.join("\n")).toMatch(/STOP: .*reachable from the internet/);
      for (const request of base.requests) expect(request.method).toBe("GET");
    }
  });

  test("a bucket whose public-access answer has an unexpected shape is cannot tell, not private", async () => {
    const base = stubApi({ worker: storeAt(8), bucket: present() });
    const fetchImpl = async (url, init) =>
      String(url).includes("/domains/managed")
        ? json(200, { success: true, result: {} })
        : base.fetchImpl(url, init);
    const { code, lines } = await run({ requests: base.requests, fetchImpl });
    expect(code).toBe(20);
    expect(lines[1]).toMatch(/^export-bucket: unknown/);
  });

  test("takes no arguments", async () => {
    const api = stubApi({ worker: storeAt(8), bucket: present() });
    const { code, errors } = await run(api, { argv: ["--create"] });
    expect(code).toBe(2);
    expect(errors[0]).toMatch(/usage/);
    expect(api.requests).toEqual([]);
  });
});
