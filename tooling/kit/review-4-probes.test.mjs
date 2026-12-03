// Review probes for the state store check and bootstrap (pull request 4). Each test states what
// must hold; a failing test is a finding in the review report. No account, no network, no process.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { makeFakeBucket } from "./fake-bucket.mjs";
import { main as bootstrapMain } from "./state-bootstrap.mjs";
import { main as checkMain } from "./state-check.mjs";
import {
  CHECK_EXIT,
  STATE_STORE_VERSION_BINDING,
  alchemyInvocation,
  makeReader,
} from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "t".repeat(40);
const SERVICE = "id: demo-app\nrepository: acme/demo-app\n";
const env = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" };
const root = fileURLToPath(new URL("../../", import.meta.url));

const json = (status, body) => new Response(JSON.stringify(body), { status });
const text = (status, body) => new Response(body, { status });
const storeAt = (version) =>
  json(200, {
    success: true,
    result: { bindings: [{ name: STATE_STORE_VERSION_BINDING, text: String(version) }] },
  });
// A private bucket answers the bucket read and both public-access reads (r2.dev and custom
// domains) in the shape Cloudflare gives them.
const bucketPresent = (url = "") =>
  url.includes("/domains/managed")
    ? json(200, { success: true, result: { enabled: false } })
    : url.includes("/domains/custom")
      ? json(200, { success: true, result: { domains: [] } })
      : json(200, { success: true, result: {} });

function api({ worker, bucket }) {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", init });
    if (String(url).includes("/workers/scripts/")) return worker();
    if (String(url).includes("/r2/buckets")) return bucket(String(url));
    throw new Error(`unexpected request: ${url}`);
  };
  return { requests, fetchImpl };
}

async function check(account) {
  const lines = [];
  const code = await checkMain({
    env,
    fetchImpl: account.fetchImpl,
    readText: (path) => (path.endsWith("service.yaml") ? SERVICE : undefined),
    expectedVersion: 8,
    out: (line) => lines.push(line),
    err: () => {},
    base: "/repo/",
  });
  return { code, lines };
}

async function bootstrap(account, overrides = {}) {
  const out = [];
  const err = [];
  const runs = [];
  let code;
  let thrown;
  try {
    code = await bootstrapMain({
      env,
      fetchImpl: account.fetchImpl,
      readText: (path) => (path.endsWith("service.yaml") ? SERVICE : undefined),
      expectedVersion: 8,
      isInteractive: true,
      ask: async () => "yes",
      runAlchemy: async (invocation) => {
        runs.push(invocation);
        return 0;
      },
      bucketFor: async () => makeFakeBucket(),
      readOrigin: () => "https://github.com/acme/demo-app.git",
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      base: "/repo/",
      ...overrides,
    });
  } catch (error) {
    thrown = error;
  }
  return { code, thrown, out, err, runs };
}

describe("probe: alchemyInvocation is the one gate, so the caller's arguments cannot reopen it", () => {
  // Alchemy reads CI through its config provider. With `--env-file <f>` that file wins over the
  // process environment (alchemy/src/Util/ConfigProvider.ts:142-144, Alchemist/Operations.ts:50-59),
  // so a file with CI=false undoes the CI=true this function sets, and the plan creates the store.
  // `--profile` and `--config`/`-c` point Alchemy at other credentials or another entrypoint (and so
  // another store) than the one the check read. `--yes`/`-y` is the documented override.
  const overriding = [
    ["--env-file", "ci-off.env"],
    ["--env-file=ci-off.env"],
    ["--yes"],
    ["-y"],
    ["--profile", "other"],
    ["--config", "other.run.ts"],
    ["-c", "other.run.ts"],
  ];
  for (const kind of ["plan", "read", "deploy", "dev"]) {
    for (const args of overriding) {
      test(`${kind} refuses ${args.join(" ")}`, () => {
        expect(() =>
          alchemyInvocation(kind, { env, args: ["x/prod", ...args], storeState: "current" }),
        ).toThrow();
      });
    }
  }
});

describe("probe: state:check never takes a refused or failed read for a missing store", () => {
  for (const status of [400, 401, 403, 408, 409, 429, 500, 502, 503, 504, 520, 522]) {
    test(`store settings read answering HTTP ${status} is cannot tell (20), never missing (10)`, async () => {
      const account = api({
        worker: () => json(status, { success: false, errors: [{ code: 10000 }] }),
        bucket: bucketPresent,
      });
      const { code, lines } = await check(account);
      expect(code).toBe(CHECK_EXIT.unknown);
      expect(lines[0]).toMatch(/^state-store: unknown/);
    });
  }

  test("a 404 with an HTML body (a proxy, not Cloudflare's API) is cannot tell", async () => {
    const account = api({
      worker: () => text(404, "<html>not found</html>"),
      bucket: bucketPresent,
    });
    expect((await check(account)).code).toBe(CHECK_EXIT.unknown);
  });

  test("a 200 that says success: false is cannot tell", async () => {
    const account = api({
      worker: () => json(200, { success: false, errors: [{ code: 10007 }] }),
      bucket: bucketPresent,
    });
    expect((await check(account)).code).toBe(CHECK_EXIT.unknown);
  });

  for (const name of ["TimeoutError", "AbortError", "TypeError"]) {
    test(`a request that fails with ${name} is cannot tell`, async () => {
      const account = api({
        worker: () => {
          throw Object.assign(new Error("request failed"), { name });
        },
        bucket: bucketPresent,
      });
      expect((await check(account)).code).toBe(CHECK_EXIT.unknown);
    });
  }

  for (const status of [401, 403, 429, 500, 503]) {
    test(`a bucket read answering HTTP ${status} is cannot tell, even with a current store`, async () => {
      const account = api({
        worker: () => storeAt(8),
        bucket: () => json(status, { success: false, errors: [{ code: 10000 }] }),
      });
      const { code, lines } = await check(account);
      expect(code).toBe(CHECK_EXIT.unknown);
      expect(lines[1]).toMatch(/^export-bucket: unknown/);
    });
  }

  test("every request is a GET without a body", async () => {
    const account = api({ worker: () => storeAt(7), bucket: bucketPresent });
    await check(account);
    expect(account.requests.length).toBeGreaterThan(0);
    for (const request of account.requests) {
      expect(request.method).toBe("GET");
      expect(request.init.body).toBeUndefined();
    }
  });

  test("a version recorded as text that is not a whole number is cannot tell", async () => {
    for (const recorded of ["8abc", "eight", "8.5", "NaN"]) {
      const account = api({ worker: () => storeAt(recorded), bucket: bucketPresent });
      expect((await check(account)).code, recorded).toBe(CHECK_EXIT.unknown);
    }
  });

  test("the reader bounds every request in time (a hung request must end as cannot tell)", async () => {
    let seen;
    const reader = makeReader({
      token: TOKEN,
      fetchImpl: async (_url, init) => {
        seen = init;
        return json(200, { success: true, result: {} });
      },
    });
    await reader.get("/accounts/x/r2/buckets/y");
    expect(seen.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("probe: state:bootstrap is a person's step", () => {
  const fresh = () =>
    api({
      worker: () => json(404, { success: false, errors: [{ code: 10007 }] }),
      bucket: () => json(404, { success: false, errors: [{ code: 10006 }] }),
    });

  for (const ci of ["true", "1", "0", "false", "no", "off", "False", " ", "github"]) {
    test(`refuses with CI=${JSON.stringify(ci)} before any request`, async () => {
      const account = fresh();
      const { code, err, runs } = await bootstrap(account, { env: { ...env, CI: ci } });
      expect(code).toBe(1);
      expect(err.join("\n")).toMatch(/CI variable is set/);
      expect(account.requests).toEqual([]);
      expect(runs).toEqual([]);
    });
  }

  // Lookalikes are built from code points so the file holds only ASCII: a zero-width space after
  // "yes", a Cyrillic small ie in place of "e", and the full-width forms of "yes".
  const zeroWidth = `yes${String.fromCharCode(0x200b)}`;
  const cyrillic = `y${String.fromCharCode(0x0435)}s`;
  const fullWidth = String.fromCharCode(0xff59, 0xff45, 0xff53);
  for (const answer of [
    "Yes",
    "YES",
    "y",
    "yes.",
    "yes!",
    zeroWidth,
    cyrillic,
    fullWidth,
    "yes\nyes",
    "'yes'",
  ]) {
    test(`refuses the answer ${JSON.stringify(answer)} and changes nothing`, async () => {
      const account = fresh();
      const { code, runs } = await bootstrap(account, { ask: async () => answer });
      expect(code).toBe(1);
      expect(account.requests.filter((request) => request.method !== "GET")).toEqual([]);
      expect(runs).toEqual([]);
    });
  }

  test("starts Alchemy with no CI in its environment and no credential on its command line", async () => {
    let state = "missing";
    const account = api({
      worker: () =>
        state === "missing" ? json(404, { success: false, errors: [{ code: 10007 }] }) : storeAt(8),
      bucket: (url) => bucketPresent(url),
    });
    const runs = [];
    const { code } = await bootstrap(account, {
      env: { ...env, CI: "" },
      runAlchemy: async (invocation) => {
        runs.push(invocation);
        state = "current";
        return 0;
      },
    });
    expect(code).toBe(0);
    expect(runs).toHaveLength(1);
    expect("CI" in runs[0].env).toBe(false);
    expect(runs[0].args.join(" ")).not.toContain(TOKEN);
    expect(runs[0].args.join(" ")).not.toContain(ACCOUNT);
  });

  test("a network failure during the first read ends with a STOP and exit 1, not an exception", async () => {
    const account = api({
      worker: () => {
        throw Object.assign(new Error("connect ETIMEDOUT"), { name: "TimeoutError" });
      },
      bucket: bucketPresent,
    });
    const { code, thrown, runs } = await bootstrap(account);
    expect(thrown).toBeUndefined();
    expect(code).toBe(1);
    expect(runs).toEqual([]);
  });
});

describe("probe: no Alchemy start outside alchemyInvocation", () => {
  const skip = new Set(["node_modules", ".git", "dist", "fixtures", "template"]);
  function* sources(folder) {
    for (const name of readdirSync(folder)) {
      if (skip.has(name)) continue;
      const path = join(folder, name);
      if (statSync(path).isDirectory()) yield* sources(path);
      else if (/\.(mjs|js|ts|tsx)$/.test(name) && !/\.test\./.test(name)) yield path;
    }
  }

  test("no source file that can start a process names alchemy as a command or argument", () => {
    const offenders = [];
    for (const top of ["tooling", "packages", "apps"]) {
      for (const path of sources(join(root, top))) {
        const source = readFileSync(path, "utf8");
        if (!/child_process|execa|Bun\.spawn|Deno\.Command/.test(source)) continue;
        if (
          /\b(?:spawn|spawnSync|execFile|execFileSync|execSync|exec)\(\s*["'`][^"'`]*\balchemy\b/.test(
            source,
          ) ||
          /["'`]exec["'`]\s*,\s*["'`]alchemy["'`]/.test(source)
        ) {
          offenders.push(path.slice(root.length));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test("no package script in the workspace starts Alchemy directly", () => {
    const offenders = [];
    const manifests = [join(root, "package.json")];
    for (const top of ["apps", "packages", "tooling"]) {
      for (const name of readdirSync(join(root, top))) {
        const path = join(root, top, name, "package.json");
        try {
          statSync(path);
          manifests.push(path);
        } catch {
          // no manifest here
        }
      }
    }
    for (const path of manifests) {
      const scripts = JSON.parse(readFileSync(path, "utf8")).scripts ?? {};
      for (const [name, command] of Object.entries(scripts)) {
        if (/\balchemy\b/.test(command)) offenders.push(`${path.slice(root.length)} ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("probe: the operator's documents never show a store-creating Alchemy command", () => {
  // Without CI=true, `alchemy state read`, `plan` and `destroy` deploy a missing store with no
  // question (alchemy/src/State/Provisioning.ts:57 refuses only in CI; @alchemy.run/cloudflare
  // src/StateStore/State.ts:177-182 then deploys it) and offer to upgrade an outdated one with yes
  // as the default (Provisioning.ts:76-78). A command an operator copies must carry CI=true itself.
  const operatorFiles = [
    "docs/state.md",
    "docs/delivery.md",
    "docs/first-deploy.md",
    "docs/troubleshooting.md",
    "skills/deploy/SKILL.md",
    "skills/manage-state-and-config/SKILL.md",
  ];
  const commandPattern =
    /`([^`]*\bvp exec alchemy (?:state read|plan|destroy)\b[^`]*)`|^((?:vp exec )?alchemy (?:state read|plan|destroy)\b.*)$/g;

  test("every `alchemy state read|plan|destroy` an operator is told to run sets CI=true on the same line", () => {
    const offenders = [];
    for (const file of operatorFiles) {
      const lines = readFileSync(join(root, file), "utf8").split("\n");
      lines.forEach((line, index) => {
        for (const match of line.matchAll(commandPattern)) {
          const command = match[1] ?? match[2];
          if (!/\bCI=true\b/.test(command)) offenders.push(`${file}:${index + 1}: ${command}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  test("no document tells an operator to run `alchemy state bootstrap` by hand", () => {
    const offenders = [];
    for (const file of operatorFiles) {
      const lines = readFileSync(join(root, file), "utf8").split("\n");
      lines.forEach((line, index) => {
        if (/\brun `(?:vp exec )?alchemy state bootstrap/.test(line)) {
          offenders.push(`${file}:${index + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  test("the store upgrade steps do not ask for an export the kit refuses on an outdated store", () => {
    // deploy.mjs state-export stops unless the store reads current (deploy.mjs:382-388), and
    // `alchemy state read` with CI=true refuses an outdated store (Provisioning.ts:74).
    const delivery = readFileSync(join(root, "docs/delivery.md"), "utf8");
    const upgrades = delivery.split("### State store upgrades")[1]?.split("\n## ")[0] ?? "";
    expect(upgrades).not.toMatch(/export first \(`vp run state:export`\)/);
  });
});

describe("probe: no account-touching script can replay a cached result", () => {
  // A cached `vp run` replays the last output with the environment hidden, so a cached state:check
  // could say `current` for an account it never read, and deploy would trust it.
  test("package scripts are not cached, and no cached task wraps a state, plan or deploy command", () => {
    const config = readFileSync(join(root, "vite.config.ts"), "utf8");
    expect(config).toMatch(/cache:\s*\{\s*scripts:\s*false/);
    const tasks = config.split(/\btasks:\s*\{/)[1] ?? "";
    expect(tasks).not.toMatch(
      /state[:-](check|bootstrap|export)|deploy\.mjs|infra:(plan|apply|drift|unlock|deploy)|alchemy/,
    );
    const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
    for (const name of [
      "state:check",
      "state:bootstrap",
      "state:export",
      "infra:plan",
      "infra:apply",
      "infra:drift",
      "infra:unlock",
      "infra:deploy",
    ]) {
      expect(scripts[name], name).toBeDefined();
    }
  });
});
