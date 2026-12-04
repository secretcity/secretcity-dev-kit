// The stack-reading delivery rules (BL-701 to BL-709) against what an app could write in its stack
// or in infra/app.ts; each test says what the rules must report. Decision 0003 (Alchemy owns the
// app) is the contract.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "./run-baseline-check.ts";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";

let fixture: FixtureProject | undefined;

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

function freshFixture(): FixtureProject {
  fixture = createFixtureProject("passing-web");
  return fixture;
}

function errors(project: FixtureProject) {
  return runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
  }).findings.filter((f) => f.severity === "error");
}

const DELIVERY = /^BL-70\d$/;
const deliveryErrors = (project: FixtureProject) =>
  errors(project)
    .filter((f) => DELIVERY.test(f.ruleId))
    .map((f) => `${f.ruleId} ${f.message}`);

/** Inserts statements at the start of the Worker's program, after the stage is known. */
function addToProgram(project: FixtureProject, statements: string) {
  project.replaceInFile(
    "alchemy.run.ts",
    '    let accessAudience = "";\n',
    `    let accessAudience = "";\n${statements}\n`,
  );
}

describe("control", () => {
  test("the passing web fixture has no delivery errors", () => {
    expect(deliveryErrors(freshFixture())).toEqual([]);
  });
});

describe("sign-in: production never looks like a Preview (0003 section 6, BL-708)", () => {
  test("production binding APP_ENV=preview is an error", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      'APP_ENV: preview ? "preview" : "production"',
      'APP_ENV: "preview"',
    );
    expect(deliveryErrors(project)).not.toEqual([]);
  });

  test("production binding a PREVIEW_* value is an error", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        ...(preview ? {} : { PREVIEW_ACCESS_AUD: "aaaaaaaa" }),\n',
    );
    expect(deliveryErrors(project)).not.toEqual([]);
  });

  test("production binding a PREVIEW_* secret (a Redacted) is an error naming it", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        ...(preview ? {} : { PREVIEW_AGENT_SECRET: Redacted.make("x") }),\n',
    );
    const found = deliveryErrors(project).join("\n");
    expect(found).toContain("BL-708");
    expect(found).toContain("PREVIEW_AGENT_SECRET");
  });

  test("control: a Preview-only PREVIEW_* secret is accepted", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        ...(preview ? { PREVIEW_AGENT_SECRET: Redacted.make("x") } : {}),\n',
    );
    expect(deliveryErrors(project)).toEqual([]);
  });
});

describe("Access is declared only from service.yaml, in production only (0003 section 1)", () => {
  test("a second Access application in production (as infra/app.ts could add) is an error", () => {
    const project = freshFixture();
    addToProgram(
      project,
      '    if (!preview) yield* Cloudflare.Access.Application("Extra", { name: "extra" });',
    );
    expect(deliveryErrors(project)).not.toEqual([]);
  });

  test("an Access policy declared in a Preview stage is an error", () => {
    const project = freshFixture();
    addToProgram(
      project,
      '    if (preview) yield* Cloudflare.Access.Policy("Open", { name: "open" });',
    );
    expect(deliveryErrors(project)).not.toEqual([]);
  });
});

describe("every physical name in a pr-<n> stage carries the stage (0003 section 5)", () => {
  test("a fixed-name resource the Worker does not bind is an error", () => {
    const project = freshFixture();
    addToProgram(project, '    yield* Cloudflare.R2.Bucket("Shared", { name: "shared-uploads" });');
    expect(deliveryErrors(project)).not.toEqual([]);
  });

  test("a Preview database named without the stage segment is an error", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "`${stackName}-users-${stack.stage}`",
      "`${stackName}-users-staging`",
    );
    expect(deliveryErrors(project)).not.toEqual([]);
  });

  test("a KV namespace titled for each stage is not reported as shared", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        CACHE: yield* Cloudflare.KV.Namespace("Cache", { title: preview ? `${stackName}-cache-${stack.stage}` : `${stackName}-cache` }),\n',
    );
    expect(deliveryErrors(project)).toEqual([]);
  });
});

describe("the retained export bucket is reserved (0003 section 3)", () => {
  test("a stack resource named alchemy-state-store-exports is an error", () => {
    const project = freshFixture();
    addToProgram(
      project,
      '    if (!preview) yield* Cloudflare.R2.Bucket("Backups", { name: ["alchemy", "state", "store", "exports"].join("-") });',
    );
    expect(errors(project)).not.toEqual([]);
  });
});
