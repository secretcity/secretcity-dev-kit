// Review probes, round 2, for the reference site stack (pull request 11). Each test states what
// must hold; a failing probe is a finding in the review report.
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { readReferenceDomain } from "../../apps/reference/stack-settings.ts";
import { parseApplyArguments, parsePlanArguments } from "./infra-guard.mjs";
import { planCode } from "./plan-code.mjs";
import { takeStackFlag } from "./infra-stacks.mjs";
import { evaluateReferenceStack, renderReferencePlan } from "./reference-plan.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");

describe("probe: a blank domain value is off and detaches", () => {
  for (const value of [" ", "\t", "\n", " \r\n\t ", " ", "　", "﻿"]) {
    test(`${JSON.stringify(value)} gives domain: null and the plan says off (detached)`, () => {
      const evaluation = evaluateReferenceStack({ KIT_REFERENCE_DOMAIN: value });
      const worker = evaluation.stages.production.workers[0];
      expect(Object.hasOwn(worker, "domain")).toBe(true);
      expect(worker.domain).toBeNull();
      expect(renderReferencePlan(evaluation)).toContain("domain:      off (detached)");
    }, 120_000);
  }

  for (const value of ["​", "‍", "⁠", "­", "\u0000"]) {
    test(`${JSON.stringify(value)} alone is refused, not taken as off`, () => {
      expect(() => readReferenceDomain(value)).toThrow();
      expect(() =>
        renderReferencePlan(evaluateReferenceStack({ KIT_REFERENCE_DOMAIN: value })),
      ).toThrow();
    }, 120_000);
  }
});

describe("probe: the domain is kit.secretcity.dev or one label under secretcity.dev", () => {
  test("the apex, other zones and suffix tricks are refused", () => {
    for (const value of [
      "secretcity.dev",
      "evilsecretcity.dev",
      "kit.secretcity.dev.evil.dev",
      "kit.secretcity.devx",
      "kit-secretcity.dev",
      "kit.secretcity.dev:443",
      "*.secretcity.dev",
      "xn--kit.secretcity.dev ",
    ]) {
      if (value.trim() === "xn--kit.secretcity.dev") continue;
      expect(() => readReferenceDomain(value), JSON.stringify(value)).toThrow();
    }
    expect(readReferenceDomain("kit.secretcity.dev")).toBe("kit.secretcity.dev");
    expect(readReferenceDomain("  kit.secretcity.dev\n")).toBe("kit.secretcity.dev");
  });
});

// A real code, so the placeholder parses as the owner's code would.
const SAMPLE_CODE = planCode({
  stack: "secretcity-dev-kit-reference",
  stage: "prod",
  commit: "0".repeat(40),
  account: "0".repeat(32),
  stateStore: { backend: "cloudflare", workerName: "alchemy-state-store" },
  tools: {},
  plan: { resources: [] },
  folder: "apps/reference",
});

/** The documented `vp run infra:*` lines for the site, as the guarded commands receive them. */
function documentedGuardedCommands() {
  const doc = read("docs/reference-site.md");
  return [...doc.matchAll(/vp run (infra:(?:plan|apply))((?: [^\n`]*)?)/g)].map((match) => ({
    line: match[0],
    script: match[1],
    // vp run passes every word after the script name through, `--` included (checked by hand).
    args: match[2]
      .trim()
      .replace(/<plan code>/g, SAMPLE_CODE)
      .split(/\s+/)
      .filter((word) => word !== ""),
  }));
}

describe("probe: the documented guarded commands parse as the reference stack", () => {
  test("each documented infra:plan or infra:apply line selects the reference stack and parses", () => {
    const commands = documentedGuardedCommands();
    expect(commands.length).toBeGreaterThanOrEqual(4);
    for (const { line, script, args } of commands) {
      const { stack, rest } = takeStackFlag(args);
      expect(stack.key, line).toBe("reference");
      if (script === "infra:plan") expect(() => parsePlanArguments(rest), line).not.toThrow();
      else
        expect(String(parseApplyArguments(rest).code).replaceAll("-", ""), line).toBe(
          SAMPLE_CODE.replaceAll("-", ""),
        );
    }
  });

  // Round 2 asked that no documented command put `--` before its arguments, because vp passes it
  // through. Since #12 (infra-guard.mjs withoutLeadingSeparator) the guarded commands accept one
  // leading `--`, and infra:plan prints its apply line with it, so the docs use the printed form.
  // The property kept: a leading `--` is the only separator, and it parses.
  test("a documented guarded command puts at most one -- and only before its arguments", () => {
    for (const { line, args } of documentedGuardedCommands()) {
      expect(args.slice(1), line).not.toContain("--");
    }
  });
});

describe("probe: the owner's branch protection command can succeed on this repository", () => {
  // secretcity/secretcity-dev-kit is owned by a user account (GitHub API: owner.type "User").
  // GitHub: "User, app, and team restrictions are only available for organization-owned
  // repositories"; the request must send `restrictions: null`.
  test("the protection JSON sends restrictions: null", () => {
    const doc = read("docs/reference-site.md");
    const json = /echo '(\{.*?\})' \| gh api -X PUT [^\n]*branches\/release\/protection/.exec(doc);
    expect(json).not.toBeNull();
    expect(JSON.parse(json[1]).restrictions).toBeNull();
  });
});

/** A scratch copy of the reference stack with its own service.yaml. */
function scratchStack(serviceYaml) {
  const folder = mkdtempSync(join(tmpdir(), "reference-state-probe-"));
  for (const path of [
    "apps/reference/alchemy.run.ts",
    "apps/reference/stack-settings.ts",
    "tooling/kit/deploy-steps.mjs",
    "package.json",
  ]) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    copyFileSync(join(root, path), join(folder, path));
  }
  writeFileSync(join(folder, "service.yaml"), serviceYaml);
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  return folder;
}

function evaluateScratch(folder) {
  const evaluator = join(root, "packages/baseline-check/src/stack-evaluator");
  const stackFile = join(folder, "apps/reference/alchemy.run.ts");
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(join(evaluator, "register.mjs")).href,
      join(evaluator, "evaluate-stack-child.mjs"),
    ],
    {
      cwd: join(folder, "apps/reference"),
      encoding: "utf8",
      timeout: 100_000,
      env: {
        ...process.env,
        KIT_REFERENCE_DOMAIN: "",
        ALCHEMY_DEV: "",
        BASELINE_CHECK_STACK_FILE: stackFile,
        BASELINE_CHECK_STAGES: JSON.stringify({
          production: "prod",
          preview: "pr-1",
          other: "dev",
        }),
      },
    },
  );
  if (run.status !== 0) return { error: run.stderr };
  return JSON.parse(run.stdout);
}

const BASE_SERVICE = "id: secretcity-dev-kit\nname: Probe\n";

describe("probe: the reference stack follows service.yaml alchemy.stateStore", () => {
  test("backend: local gives local state, and the plan says so", () => {
    const evaluation = evaluateScratch(
      scratchStack(`${BASE_SERVICE}alchemy:\n  stateStore:\n    backend: local\n`),
    );
    expect(evaluation.error).toBeUndefined();
    expect(evaluation.state).toEqual({ local: true });
    expect(renderReferencePlan(evaluation)).toMatch(/^state: {2}local: /m);
  }, 120_000);

  test("a named store Worker and domain are passed on, and the plan names them", () => {
    const evaluation = evaluateScratch(
      scratchStack(
        `${BASE_SERVICE}alchemy:\n  stateStore:\n    workerName: probe-state\n    domain: state.example.test\n`,
      ),
    );
    expect(evaluation.error).toBeUndefined();
    expect(evaluation.state).toEqual({
      store: { workerName: "probe-state", domain: "state.example.test" },
    });
    expect(renderReferencePlan(evaluation)).toContain("probe-state on state.example.test");
  }, 120_000);

  test("no setting gives the account's shared store", () => {
    const evaluation = evaluateScratch(scratchStack(BASE_SERVICE));
    expect(evaluation.error).toBeUndefined();
    expect(evaluation.state).toEqual({ store: {} });
  }, 120_000);

  test("a malformed setting stops the stack instead of falling back to the shared store", () => {
    const evaluation = evaluateScratch(
      scratchStack(`${BASE_SERVICE}alchemy:\n  stateStore:\n    backend: s3\n`),
    );
    expect(evaluation.error ?? "").toMatch(/backend must be cloudflare or local/);
  }, 120_000);
});

/** A scratch Git repository with the release check's files, tagged at its release. */
function releaseRepository() {
  const repo = mkdtempSync(join(tmpdir(), "reference-release-probe2-"));
  for (const path of [
    "tooling/kit/reference-release.mjs",
    "apps/reference/stack-settings.ts",
    ".gitignore",
  ]) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    copyFileSync(join(root, path), join(repo, path));
  }
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "probe", version: "9.9.9" }));
  mkdirSync(join(repo, "apps/reference/src/routes"), { recursive: true });
  writeFileSync(join(repo, "apps/reference/src/routes/index.tsx"), "export {};\n");
  mkdirSync(join(repo, "packages/ui/src"), { recursive: true });
  writeFileSync(join(repo, "packages/ui/src/index.ts"), "export {};\n");
  const id = ["-c", "user.name=probe", "-c", "user.email=probe@example.test"];
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "release");
  git(...id, "add", "-A");
  git(...id, "commit", "-q", "-m", "release");
  git(...id, "tag", "-a", "v9.9.9", "-m", "release");
  return { repo, git };
}
async function problemsIn(repo) {
  const module = await import(
    pathToFileURL(join(repo, "tooling/kit/reference-release.mjs")).href + "?" + Math.random()
  );
  return module.readRelease().problems;
}
function put(repo, path, text = "export {};\n") {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

describe("probe: the release check, round 2", () => {
  test("an ignored file in packages/ is not clean", async () => {
    const { repo } = releaseRepository();
    put(repo, "packages/ui/src/theme.local");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("an ignored .env in packages/ is not clean", async () => {
    const { repo } = releaseRepository();
    put(repo, "packages/ui/.env", "KIT_REFERENCE_DOMAIN=kit.secretcity.dev\n");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("dependencies and build output in packages/ are allowed (control)", async () => {
    const { repo } = releaseRepository();
    put(repo, "packages/ui/node_modules/x/index.js");
    put(repo, "packages/ui/dist/index.js");
    put(repo, "apps/reference/dist/index.html", "<!doctype html>\n");
    expect(await problemsIn(repo)).toEqual([]);
  });

  test("an apps/reference/.env.production is refused", async () => {
    const { repo } = releaseRepository();
    put(repo, "apps/reference/.env.production", "KIT_REFERENCE_DOMAIN=kit.secretcity.dev\n");
    expect((await problemsIn(repo)).join(" ")).toContain("apps/reference/.env.production");
  });

  test("an ignored route file under a folder named dist is not clean (the router builds it)", async () => {
    const { repo } = releaseRepository();
    put(repo, "apps/reference/src/routes/dist/extra.tsx");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("a tracked file hidden with skip-worktree and then changed is not clean", async () => {
    const { repo, git } = releaseRepository();
    git("update-index", "--skip-worktree", "apps/reference/src/routes/index.tsx");
    put(repo, "apps/reference/src/routes/index.tsx", "export const changed = true;\n");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("an annotated tag on another commit is refused", async () => {
    const { repo, git } = releaseRepository();
    put(repo, "apps/reference/src/routes/later.tsx");
    git("-c", "user.name=probe", "-c", "user.email=probe@example.test", "add", "-A");
    git("-c", "user.name=probe", "-c", "user.email=probe@example.test", "commit", "-q", "-m", "x");
    expect(await problemsIn(repo)).not.toEqual([]);
  });
});
