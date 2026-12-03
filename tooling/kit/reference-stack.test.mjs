// The reference site's stack stays public and small (docs/reference-site.md). These tests run the
// stack's own program against recorders (no account, network or Alchemy) and read the sources of
// the stack and of the site, so a later edit that adds Access, a database, a secret, another stage
// or a call to the app's API fails here.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import {
  REFERENCE_DOMAIN_VARIABLE,
  REFERENCE_RELEASE_BRANCH,
  REFERENCE_STACK_NAME,
  REFERENCE_STAGE,
  REFERENCE_WORKER_NAME,
  readReferenceDomain,
} from "../../apps/reference/stack-settings.ts";
import { domainOf, evaluateReferenceStack, renderReferencePlan } from "./reference-plan.mjs";
import { releaseProblems } from "./reference-release.mjs";
import { readManifest } from "./deploy-steps.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const withoutComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const stack = withoutComments(read("apps/reference/alchemy.run.ts"));

/** Every file under `folder` whose name matches, skipping build output and dependencies. */
function sourcesUnder(folder, pattern) {
  const found = [];
  for (const name of readdirSync(join(root, folder))) {
    if (["node_modules", "dist", ".alchemy"].includes(name)) continue;
    const path = `${folder}/${name}`;
    if (statSync(join(root, path)).isDirectory()) found.push(...sourcesUnder(path, pattern));
    else if (pattern.test(name)) found.push(path);
  }
  return found;
}

describe("what the stack evaluates to", () => {
  const evaluation = evaluateReferenceStack();
  const production = evaluation.stages.production;

  test("the production stage is one Worker serving static assets, and nothing else", () => {
    expect(production.ok).toBe(true);
    expect(production.resources).toEqual([]);
    expect(production.workers).toHaveLength(1);
    const [worker] = production.workers;
    expect(worker.rootDir).toBe(".");
    // No entry module: no Worker code is uploaded, and nothing runs before the assets.
    expect(worker.main).toBeUndefined();
    expect(worker.assets).toEqual({ notFoundHandling: "single-page-application" });
    expect(worker.env).toEqual({});
  });

  test("its names are fixed and differ from the app stack's", () => {
    const appId = readManifest(read("service.yaml")).id;
    expect(evaluation.name).toBe(REFERENCE_STACK_NAME);
    expect(production.workers[0].name).toBe(REFERENCE_WORKER_NAME);
    expect(REFERENCE_STACK_NAME).not.toBe(appId);
    expect(REFERENCE_WORKER_NAME).not.toBe(appId);
    // Not derived from service.yaml: a renamed app must not rename (and so re-create) the site.
    expect(stack).not.toMatch(/\.id\b/);
    expect(stack).toMatch(/stackName: REFERENCE_STACK_NAME,/);
  });

  test("the custom domain is off by default and is the one the person sets", () => {
    // Off is `null`, which detaches every custom domain; leaving it out would leave one in place.
    expect(Object.hasOwn(production.workers[0], "domain")).toBe(true);
    expect(production.workers[0].domain).toBeNull();
    expect(domainOf(production.workers[0])).toBe("");
    const on = evaluateReferenceStack({ [REFERENCE_DOMAIN_VARIABLE]: "kit.secretcity.dev" });
    expect(domainOf(on.stages.production.workers[0])).toBe("kit.secretcity.dev");
    expect(renderReferencePlan(on)).toContain("domain:      kit.secretcity.dev");
    expect(renderReferencePlan(evaluation)).toContain(
      `domain:      off (detached); set ${REFERENCE_DOMAIN_VARIABLE} to turn it on`,
    );
  }, 30_000);

  test("a value that is not a hostname stops the plan before anything is declared", () => {
    for (const value of [
      "https://kit.secretcity.dev",
      "kit.secretcity.dev/x",
      "*.secretcity.dev",
      "secretcity.dev",
      "a.b.kit.secretcity.dev",
      "board.secretcity.dev",
      "kit.example.test",
    ]) {
      const bad = evaluateReferenceStack({ [REFERENCE_DOMAIN_VARIABLE]: value });
      expect(bad.stages.production.ok, value).toBe(false);
      expect(bad.stages.production.error, value).toContain(REFERENCE_DOMAIN_VARIABLE);
    }
    // Each value starts a Node process; the shared runner is slow at that.
  }, 60_000);

  test("no stage but production evaluates: never a Preview", () => {
    for (const label of ["preview", "other"]) {
      expect(evaluation.stages[label].ok, label).toBe(false);
      expect(evaluation.stages[label].error, label).toContain(`the ${REFERENCE_STAGE} stage only`);
    }
  });

  test("the plan text says what it holds and changes nothing", () => {
    const text = renderReferencePlan(evaluation);
    expect(text).toContain(`stack:  ${REFERENCE_STACK_NAME}`);
    expect(text).toContain("bindings:    none");
    expect(text).toContain("Other resources: none.");
    expect(text).toContain("PLAN DONE: nothing was changed.");
  });
});

describe("the domain value", () => {
  test("empty or spaces is off; a hostname is kept; anything else throws", () => {
    expect(readReferenceDomain(undefined)).toBe("");
    expect(readReferenceDomain("  ")).toBe("");
    expect(readReferenceDomain(" kit.secretcity.dev ")).toBe("kit.secretcity.dev");
    expect(readReferenceDomain("next.kit.secretcity.dev")).toBe("next.kit.secretcity.dev");
    // The apex and anything deeper or elsewhere are refused.
    for (const value of [
      "secretcity.dev",
      "www.secretcity.dev",
      "board.secretcity.dev",
      "preview.secretcity.dev",
      "a.b.kit.secretcity.dev",
      "a.b.secretcity.dev",
      "kit.secretcity.com",
      "kit.example.dev",
    ]) {
      expect(() => readReferenceDomain(value), value).toThrow(REFERENCE_DOMAIN_VARIABLE);
    }
    for (const value of [
      "Kit.secretcity.dev",
      "kit.secretcity.dev:443",
      "a b.dev",
      "kit.",
      ".dev",
      "a,b.dev",
    ]) {
      expect(() => readReferenceDomain(value), value).toThrow(REFERENCE_DOMAIN_VARIABLE);
    }
  });
});

describe("the stack's source stays public and small", () => {
  test("declares no Access, D1, R2, KV, queue, secret or state store of its own", () => {
    for (const forbidden of [
      /Cloudflare\.Access\b/,
      /\bAccess\.Application\b/,
      /Cloudflare\.D1\b/,
      /Cloudflare\.R2\b/,
      /Cloudflare\.KV\b/,
      /Cloudflare\.Queues?\b/,
      /Cloudflare\.(?:SecretsStore|Secret)\b/,
      /Cloudflare\.Hyperdrive\b/,
      /\bRedacted\b/,
    ]) {
      expect(stack, String(forbidden)).not.toMatch(forbidden);
    }
    // The stack creates nothing for the store it uses.
    expect(stack.match(/Cloudflare\.state\(/g)).toHaveLength(1);
  });

  test("follows service.yaml alchemy.stateStore through the function the guarded commands use", () => {
    expect(stack).toContain("../../service.yaml");
    expect(stack).toMatch(/stateStoreFrom\(/);
    expect(stack).toMatch(/stateStore\.backend === "local"\s*\?\s*Alchemy\.localState\(\)/);
    expect(stack.match(/Alchemy\.localState\(/g)).toHaveLength(1);
  });

  test("has one Worker declaration, no entry module and no bindings", () => {
    expect(stack.match(/Cloudflare\.Website\.Vite\(/g)).toHaveLength(1);
    expect(stack).not.toMatch(/\bmain\s*:/);
    expect(stack).not.toMatch(/\benv\s*:/);
    expect(stack).not.toMatch(/runWorkerFirst/);
  });

  test("makes the production stage only, never adopts, and reads one environment value", () => {
    expect(stack).toMatch(/isReferenceStage\(stack\.stage\)/);
    expect(stack).not.toMatch(/\badopt\b|--adopt/);
    expect(stack).not.toMatch(/isPreviewStage|pr-/);
    expect(stack.match(/Config\.String\(/g)).toHaveLength(1);
    expect(stack).toContain("Config.String(REFERENCE_DOMAIN_VARIABLE)");
    // The one other environment read is the guard that refuses local dev mode.
    expect(stack.match(/process\.env/g)).toHaveLength(1);
    expect(stack).toMatch(/process\.env\.ALCHEMY_DEV === "true"/);
  });

  test("the app stack imports nothing of it and it imports nothing of the app", () => {
    expect(withoutComments(read("alchemy.run.ts"))).not.toMatch(/apps\/reference|stack-settings/);
    expect(stack).not.toMatch(/@secretcity\/app-worker|apps\/web|infra\/app/);
  });

  test("no script applies it: only the offline plan and the release check, in the site's own package", () => {
    const scripts = JSON.parse(read("apps/reference/package.json")).scripts;
    expect(scripts.plan).toBe("node ../../tooling/kit/reference-site.mjs plan");
    expect(scripts["release-check"]).toBe(
      "node ../../tooling/kit/reference-site.mjs release-check",
    );
    // Nothing of it in the root package.json: an app made from the kit has no apps/reference.
    const root = JSON.parse(read("package.json")).scripts;
    expect(Object.keys(root).filter((name) => /reference/.test(name))).toEqual([]);
    expect(Object.values(root).join("\n")).not.toMatch(/apps\/reference|reference-/);
    for (const file of ["reference-site.mjs", "reference-plan.mjs", "reference-release.mjs"]) {
      const source = withoutComments(read(`tooling/kit/${file}`));
      expect(source, file).not.toMatch(/(?<![.\w])alchemy\s*["',]|deploy|--yes|--adopt|destroy/i);
    }
  });
});

describe("the site stays safe to be public", () => {
  test("its code never reads the Access identity or calls the app", () => {
    const files = [
      ...sourcesUnder("apps/reference/src", /\.(?:ts|tsx|css|html)$/),
      ...sourcesUnder("apps/reference/build", /\.(?:ts|tsx)$/),
      "apps/reference/index.html",
      "apps/reference/vite.config.ts",
    ].filter((path) => !/\.test\.tsx?$/.test(path));
    expect(files.length).toBeGreaterThan(20);
    const forbidden = [
      /\bfetch\s*\(/,
      /XMLHttpRequest|WebSocket|EventSource|sendBeacon/,
      /["'`]\/api\//,
      /CF_Authorization|Cf-Access|cf-access|cdn-cgi\/access/i,
      /ACCESS_AUD|ACCESS_TEAM_DOMAIN|APP_ROLES|LOCAL_USER_/,
      /@secretcity\/app-worker/,
      /\bcookie\b/i,
    ];
    const hits = [];
    for (const path of files) {
      const text = withoutComments(read(path));
      for (const pattern of forbidden) {
        if (pattern.test(text)) hits.push(`${path}: ${pattern}`);
      }
    }
    expect(hits).toEqual([]);
  });

  test("its package depends on neither the app's Worker code nor a database", () => {
    const manifest = JSON.parse(read("apps/reference/package.json"));
    const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    expect(dependencies).not.toContain("@secretcity/app-worker");
    // What the stack file imports is declared, so a copy of the package installs it.
    for (const name of ["alchemy", "@alchemy.run/cloudflare", "effect", "yaml"]) {
      expect(dependencies, name).toContain(name);
    }
    expect(dependencies.filter((name) => /zod|workers-types|sqlite|d1/i.test(name))).toEqual([]);
  });

  test("it has no migrations, Worker folder or secrets file", () => {
    const files = sourcesUnder("apps/reference", /.*/).map((path) =>
      relative("apps/reference", path),
    );
    expect(files.filter((path) => /^(migrations|worker)\//.test(path))).toEqual([]);
    expect(files.filter((path) => /(^|\/)\.(env|dev\.vars)/.test(path))).toEqual([]);
  });

  test("it sends strict headers: same-origin scripts, no framing, no other origin", () => {
    const headers = read("apps/reference/public/_headers");
    const policy = /Content-Security-Policy: (.*)/.exec(headers)?.[1] ?? "";
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    // The app's policy: no inline <style>, only style attributes.
    expect(policy).toContain("style-src 'self'; style-src-attr 'unsafe-inline';");
    expect(policy).not.toMatch(/https?:|\*|unsafe-eval/);
    expect(headers).toContain("X-Content-Type-Options: nosniff");
  });
});

describe("the release check", () => {
  const head = "a".repeat(40);
  const other = "b".repeat(40);
  const good = {
    version: "2.0.0",
    tagCommit: head,
    tagType: "tag",
    head,
    branchCommit: head,
    unexpected: [],
    envFiles: [],
  };

  test("passes at the tag, on the release branch, clean", () => {
    expect(releaseProblems(good)).toEqual([]);
    // A checkout without origin/release (a fresh clone of the branch in CI) is judged by the tag.
    expect(releaseProblems({ ...good, branchCommit: undefined })).toEqual([]);
  });

  test("refuses a missing tag, a head that is not the tag, another branch head and a dirty tree", () => {
    expect(releaseProblems({ ...good, tagCommit: undefined }).join("\n")).toContain(
      "git fetch origin --tags",
    );
    expect(releaseProblems({ ...good, tagCommit: other }).join("\n")).toContain(
      `the ${REFERENCE_RELEASE_BRANCH} branch must be at the tag`,
    );
    expect(releaseProblems({ ...good, branchCommit: other }).join("\n")).toContain(
      `origin/${REFERENCE_RELEASE_BRANCH}`,
    );
    expect(
      releaseProblems({ ...good, unexpected: ["apps/reference/src/routes/x.tsx"] }).join("\n"),
    ).toContain("apps/reference/src/routes/x.tsx");
    expect(releaseProblems({ ...good, envFiles: ["apps/reference/.env"] }).join("\n")).toContain(
      "apps/reference/.env",
    );
    expect(releaseProblems({ ...good, tagType: "commit" }).join("\n")).toContain("lightweight");
  });

  test("refuses a version that is not x.y.z", () => {
    expect(releaseProblems({ ...good, version: "2.0" })).toHaveLength(1);
    expect(releaseProblems({ ...good, version: "2.0.0-rc.1" })).toHaveLength(1);
  });
});
