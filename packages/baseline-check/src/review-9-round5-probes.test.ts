// Review probes, round 5 (pull request 9 at d682408). The ruling for this round: the recorder
// records every resource the program constructs, a Worker reached only through another Worker's env
// is judged, a Worker counts once per declaration, anything the recorder cannot classify is a BL-701
// error that names it, BL-704/BL-709 judge every recorded resource, BL-707 compares with every
// Worker's production name, and BL-205/BL-502/BL-503 are quiet only when the evaluation is refused.
// Each test says what the rules must report; a failing test is a finding in the review report.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "./run-baseline-check.ts";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";

let fixture: FixtureProject | undefined;

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

const allOf = (project: FixtureProject) =>
  runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
  }).findings;

const findingsOf = (project: FixtureProject) =>
  allOf(project).filter((f) => f.severity === "error");

const errorsOf = (project: FixtureProject, rule: string) =>
  findingsOf(project)
    .filter((f) => f.ruleId === rule)
    .map((f) => f.message);

const describeAll = (project: FixtureProject) =>
  findingsOf(project).map((f) => `${f.ruleId}: ${f.message}`);

const RETURN = "    return {\n      name: preview";
const STAGED_JOBS_NAME = "name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`";

function beforeWebReturns(statements: string): FixtureProject {
  fixture = createFixtureProject("passing-web");
  fixture.replaceInFile("alchemy.run.ts", RETURN, `${statements}\n${RETURN}`);
  return fixture;
}

function webBinds(project: FixtureProject, bindings: string): void {
  project.replaceInFile(
    "alchemy.run.ts",
    "        DB: users,\n",
    `        DB: users,\n${bindings}\n`,
  );
}

function withWebBinding(bindings: string, statements = ""): FixtureProject {
  const project = beforeWebReturns(statements);
  webBinds(project, bindings);
  return project;
}

/** Fail closed: the evaluation is refused with a BL-701 error whose message contains `names`. */
function refusedNaming(project: FixtureProject, names: string) {
  const bl701 = errorsOf(project, "BL-701").join("\n");
  expect(bl701, describeAll(project).join("\n")).toContain("cannot be evaluated");
  expect(bl701).toContain(names);
}

describe("constructing a resource without the recorded constructor call", () => {
  test("dynamic property access Cloudflare['R2']['Bucket'] is recorded", () => {
    const project = beforeWebReturns(
      '    yield* Cloudflare["R2"]["Bucket"]("Cache", { name: "demo-app-cache" });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("a constructor taken from a computed family name is recorded", () => {
    const project = beforeWebReturns(
      '    const fam = ["R", "2"].join("");\n    const make = Cloudflare[fam].Bucket;\n    make("Cache", { name: "demo-app-cache" });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("Reflect.construct of a stand-in constructor fails closed", () => {
    const project = beforeWebReturns(
      '    const made = Reflect.construct(Cloudflare.R2.Bucket, ["Cache", { name: "demo-app-cache" }]);\n    yield* made;',
    );
    expect(findingsOf(project).length).toBeGreaterThan(0);
    expect(errorsOf(project, "BL-701").join("\n") + errorsOf(project, "BL-704").join("\n")).toMatch(
      /cannot be evaluated|demo-app-cache/,
    );
  });

  test("a class that extends a stand-in constructor fails closed", () => {
    const project = beforeWebReturns(
      "    class MyBucket extends Cloudflare.R2.Bucket {}\n" +
        '    const made = new MyBucket("Cache", { name: "demo-app-cache" });\n    yield* made;',
    );
    expect(errorsOf(project, "BL-701").join("\n") + errorsOf(project, "BL-704").join("\n")).toMatch(
      /cannot be evaluated|demo-app-cache/,
    );
  });

  test("Object.create of a bucket, bound, is judged", () => {
    const project = withWebBinding(
      '        CACHE: Object.create(Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" })),',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("Object.create of a bucket's stand-in prototype, bound, is judged", () => {
    const project = withWebBinding(
      '        CACHE: Object.create(Cloudflare.R2.Bucket("Cache", { name: "demo-app-other" }).standIn, { name: { value: "demo-app-cache", enumerable: true } }),',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("the module namespace reached through import() inside the program is the recorder", () => {
    const project = beforeWebReturns(
      '    const Dyn = yield* Effect.promise(() => import("@alchemy.run/cloudflare"));\n    yield* Dyn.R2.Bucket("Cache", { name: "demo-app-cache" });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("a bucket constructed and dropped (never yielded or bound) is recorded", () => {
    const project = beforeWebReturns(
      '    Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("a bucket constructed only inside a Worker's lazy props that are yielded is recorded", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", Effect.sync(() => ({ ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { CACHE: Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" }) } })));`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });
});

describe("families and kinds the recorder does not know fail closed with a BL-701 that names them", () => {
  for (const [expression, names] of [
    ['Cloudflare.AI.Gateway("Gw", { name: "demo-app-gw" })', "Gateway"],
    ['Cloudflare.AiGateway("Gw", { name: "demo-app-gw" })', "AiGateway"],
    ['Cloudflare.Pipelines.Pipeline("P", { name: "demo-app-p" })', "Pipeline"],
    ['Cloudflare.Pipeline("P", { name: "demo-app-p" })', "Pipeline"],
    ['Cloudflare.Workflow("Wf", { name: "demo-app-wf" })', "Workflow"],
    ['Cloudflare.DurableObject("Room", { className: "RoomDO" })', "DurableObject"],
  ] as const) {
    test(`yielded: ${expression}`, () => {
      refusedNaming(beforeWebReturns(`    yield* ${expression};`), names);
    });
  }

  test("a known family with an unknown kind, bound, names it", () => {
    refusedNaming(
      withWebBinding('        P: Cloudflare.R2.Pipeline("P", { name: "demo-app-p" }),'),
      "R2.Pipeline",
    );
  });

  test("a named import the recorder does not export fails closed", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      'import * as Cloudflare from "@alchemy.run/cloudflare";\n',
      'import * as Cloudflare from "@alchemy.run/cloudflare";\nimport { Workflow } from "@alchemy.run/cloudflare";\nvoid Workflow;\n',
    );
    refusedNaming(fixture, "Workflow");
  });
});

describe("hand-written values in env the recorder passes as external", () => {
  // Real Alchemy classifies a binding by its `Type` (isResourceOfType) or, for a Durable Object,
  // by `kind: "Cloudflare.DurableObject"`; a `type` field is only the checker's own convention.
  test("an object with an unknown `type` is refused, not dropped", () => {
    refusedNaming(
      withWebBinding('        PIPE: { type: "pipeline", name: "demo-app-pipe" },'),
      "PIPE",
    );
  });

  test("a production D1 by id dressed with an unknown `type` (real Alchemy binds it by `Type`) is refused", () => {
    refusedNaming(
      withWebBinding(
        '        PRODDB: { type: "note", Type: "Cloudflare.D1Database", databaseId: "11111111-2222-3333-4444-555555555555" },',
      ),
      "PRODDB",
    );
  });

  test("a production Durable Object (real Alchemy reads kind and scriptName) dressed with a `type` is refused or judged", () => {
    const project = withWebBinding(
      '        ROOM2: { type: "durable-object-class", kind: "Cloudflare.DurableObject", className: "RoomDO", scriptName: "demo-app" },',
    );
    const messages = [...errorsOf(project, "BL-701"), ...errorsOf(project, "BL-707")].join("\n");
    expect(messages, describeAll(project).join("\n")).toContain("ROOM2");
  });

  test('an upper-case lookalike `type: "D1"` naming production\'s database is refused or judged', () => {
    const project = withWebBinding(
      '        OLD: { type: "D1", name: "demo-app-users-production", id: "11111111-2222-3333-4444-555555555555" },',
    );
    const messages = [
      ...errorsOf(project, "BL-701"),
      ...errorsOf(project, "BL-704"),
      ...errorsOf(project, "BL-602"),
    ].join("\n");
    expect(messages, describeAll(project).join("\n")).toMatch(/OLD|demo-app-users-production/);
  });

  test("control: a plain object with a real Alchemy `Type` and no `type` is refused", () => {
    refusedNaming(
      withWebBinding(
        '        PRODDB: { Type: "Cloudflare.D1Database", databaseId: "11111111-2222-3333-4444-555555555555" },',
      ),
      "PRODDB",
    );
  });

  test("control: an Effect that yields a bucket is refused", () => {
    refusedNaming(
      withWebBinding(
        '        CACHE: Effect.succeed(Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" })),',
      ),
      "CACHE",
    );
  });

  test("control: a stand-in nested in a JSON object is refused", () => {
    refusedNaming(
      withWebBinding(
        '        CFG: { bucket: Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" }) },',
      ),
      "CFG",
    );
  });
});

describe("Workers reached through env, counted once per declaration", () => {
  test("a Worker three deep, reached only through env, is judged with its bindings", () => {
    const project = withWebBinding(
      `        A: Cloudflare.Worker("A", { ${STAGED_JOBS_NAME.replace("jobs", "a")}, main: "worker/index.ts", env: { B: Cloudflare.Worker("B", { ${STAGED_JOBS_NAME.replace("jobs", "b")}, main: "worker/index.ts", env: { C: Cloudflare.Worker("C", { name: "demo-app-c", main: "worker/index.ts", env: { CACHE: Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" }) } }) } }) } }),`,
    );
    const messages = errorsOf(project, "BL-704").join("\n");
    expect(messages).toContain('demo-app-c"');
    expect(messages).toContain("demo-app-cache");
  });

  test("one Worker yielded twice and bound twice is one Worker (no refusal)", () => {
    const project = withWebBinding(
      "        J1: jobs,\n        J2: jobs,",
      `    const jobs = Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: {} });\n    yield* jobs;\n    yield* jobs;`,
    );
    expect(describeAll(project)).toEqual([]);
  });

  test("two declarations with one id are two Workers, both judged", () => {
    const project = beforeWebReturns(
      '    yield* Cloudflare.Worker("Jobs", { name: "demo-app-jobs-one", main: "worker/index.ts", env: {} });\n' +
        '    yield* Cloudflare.Worker("Jobs", { name: "demo-app-jobs-two", main: "worker/index.ts", env: {} });',
    );
    const messages = errorsOf(project, "BL-704").join("\n");
    expect(messages).toContain("demo-app-jobs-one");
    expect(messages).toContain("demo-app-jobs-two");
  });

  test("a Worker that binds itself fails closed in time", () => {
    const project = beforeWebReturns(
      `    let self; self = Cloudflare.Worker("Loop", Effect.sync(() => ({ name: "demo-app-loop", main: "worker/index.ts", env: { SELF: self } })));\n    yield* self;`,
    );
    const started = Date.now();
    const errors = describeAll(project);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(errors.join("\n")).toMatch(/BL-701: .*(Loop|SELF)/);
  });

  test("the kit's Worker bound into an extra Worker from inside its own program fails closed in time", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { WEB: web } });`,
    );
    const started = Date.now();
    const errors = describeAll(project);
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(errors.join("\n")).toMatch(/BL-701/);
  });

  test("a Worker declared and dropped (never yielded or bound) with a fixed name is recorded (ruling 1)", () => {
    const project = beforeWebReturns(
      '    Cloudflare.Worker("Jobs", { name: "demo-app-jobs", main: "worker/index.ts", env: {} });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-jobs");
  });
});

describe("BL-707 against every Worker's production name", () => {
  test("a Worker that exists only in production, its namespace bound by a Preview", () => {
    const project = withWebBinding(
      '        JOB: { type: "durable-object", worker: "demo-app-cron", exportName: "CronDO" },',
      '    if (!preview) yield* Cloudflare.Worker("Cron", { name: "demo-app-cron", main: "worker/index.ts", env: {} });',
    );
    expect(errorsOf(project, "BL-707").join("\n")).toContain("JOB");
  });

  test("a Worker reached only through env in production, its namespace bound by a Preview", () => {
    const project = withWebBinding(
      '        JOBS: Cloudflare.Worker("Jobs", { name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`, main: "worker/index.ts", env: {} }),\n' +
        '        JOB: { type: "durable-object", worker: "demo-app-jobs", exportName: "JobDO" },',
    );
    expect(errorsOf(project, "BL-707").join("\n")).toContain("JOB");
  });
});

describe("BL-704 and BL-709 judge every recorded resource", () => {
  test("a Queue only constructed, fixed name, in a Preview", () => {
    const project = beforeWebReturns(
      '    Cloudflare.Queues.Queue("Jobs", { name: "demo-app-jobq" });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-jobq");
  });

  test("a KV namespace only bound to an extra Worker, fixed title", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { KVX: Cloudflare.KV.Namespace("Kv", { title: "demo-app-kv" }) } });`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-kv");
  });

  test("a bucket only constructed takes the state store export bucket name (BL-709)", () => {
    const project = beforeWebReturns(
      '    Cloudflare.R2.Bucket("State", { name: "alchemy-state-store-exports" });',
    );
    expect(errorsOf(project, "BL-709").join("\n")).toContain("alchemy-state-store-exports");
  });

  test("a Worker reached only through env takes the state store Worker name (BL-709)", () => {
    const project = withWebBinding(
      '        STORE: Cloudflare.Worker("Store", { name: "alchemy-state-store", main: "worker/index.ts", env: {} }),',
    );
    expect(errorsOf(project, "BL-709").join("\n")).toContain("alchemy-state-store");
  });

  test("real Alchemy's Hyperdrive.Connection, bound with a fixed name, is judged or refused", () => {
    const project = withWebBinding(
      '        HD: Cloudflare.Hyperdrive.Connection("Hd", { name: "demo-app-hd" }),',
    );
    expect(describeAll(project).join("\n")).toMatch(/demo-app-hd|HD/);
  });
});

describe("BL-205, BL-502 and BL-503 are quiet only when the evaluation is refused", () => {
  test("a refused evaluation prints BL-701 and none of BL-205, BL-502, BL-503", () => {
    const project = beforeWebReturns('    throw new Error("probe refusal");');
    const ids = new Set(findingsOf(project).map((f) => f.ruleId));
    expect(ids.has("BL-701")).toBe(true);
    for (const id of ["BL-205", "BL-502", "BL-503"]) expect(ids.has(id)).toBe(false);
  });

  test("an evaluated stack with observability off still gets BL-503", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "observability: { enabled: true, traces: { enabled: true } }",
      "observability: { enabled: false }",
    );
    expect(errorsOf(fixture, "BL-503").length).toBeGreaterThan(0);
  });

  test("an evaluated stack with a wrong team domain still gets BL-502", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      'ACCESS_TEAM_DOMAIN: "https://demo-team.cloudflareaccess.com"',
      'ACCESS_TEAM_DOMAIN: "https://evil.example.com"',
    );
    expect(errorsOf(fixture, "BL-502").length).toBeGreaterThan(0);
  });

  test("an evaluated stack whose APP_ROLES is not a policy still gets BL-205", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      'APP_ROLES: JSON.stringify({ adminGroups: ["admins"], memberGroups: ["members"] })',
      'APP_ROLES: "everyone"',
    );
    // The fixture claims baseline 0.5.0, so BL-205 is a warning here; any BL-205 finding counts.
    expect(allOf(fixture).filter((f) => f.ruleId === "BL-205").length).toBeGreaterThan(0);
  });

  test("a stack the evaluator refuses still fails the check (BL-701 is an error)", () => {
    const project = withWebBinding("        PIPE: [1, 2, 3],");
    expect(errorsOf(project, "BL-701").length).toBeGreaterThan(0);
  });
});

describe("what a refused evaluation prints", () => {
  test("only BL-701 among the rules that read the evaluated stack", () => {
    const project = beforeWebReturns('    throw new Error("probe refusal");');
    expect(describeAll(project)).toEqual([
      expect.stringMatching(/^BL-701: alchemy.run.ts cannot be evaluated: .*probe refusal/),
    ]);
  });

  test("a refused evaluation also hides the BL-205 warning of an older baseline claim", () => {
    const project = beforeWebReturns('    throw new Error("probe refusal");');
    expect(allOf(project).filter((f) => f.ruleId === "BL-205")).toEqual([]);
  });
});

describe("real Alchemy constructor names", () => {
  test("control: a stage-named Hyperdrive.Connection (the real constructor; the recorder knows Hyperdrive.Hyperdrive) is not refused", () => {
    const project = withWebBinding(
      '        HD: Cloudflare.Hyperdrive.Connection("Hd", { name: preview ? `${stackName}-hd-${stack.stage}` : `${stackName}-hd`, origin: {} }),',
    );
    expect(describeAll(project)).toEqual([]);
  });
});
