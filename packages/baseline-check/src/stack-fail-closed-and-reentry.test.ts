// The evaluator fails closed: a resource built around the recorder, a family or kind it does not
// model, and a hand-written env value it cannot read are each a BL-701 error that names them. A
// Worker counts once per declaration and is created only when yielded or bound, as Alchemy does;
// a Worker that binds itself is refused. BL-704/BL-709 judge every recorded resource, BL-707
// compares with every Worker's production name, and BL-205/BL-502/BL-503 are quiet only when the
// evaluation is refused.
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

  test("Object.create of a bucket, bound, is refused naming the binding", () => {
    const project = withWebBinding(
      '        CACHE: Object.create(Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" })),',
    );
    refusedNaming(project, "CACHE");
  });

  test("Object.create of a bucket's stand-in prototype, bound, is refused naming the binding", () => {
    const project = withWebBinding(
      '        CACHE: Object.create(Cloudflare.R2.Bucket("Cache", { name: "demo-app-other" }).standIn, { name: { value: "demo-app-cache", enumerable: true } }),',
    );
    refusedNaming(project, "CACHE");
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
      'import * as Cloudflare from "@alchemy.run/cloudflare";\nimport { Workflow } from "@alchemy.run/cloudflare";\nWorkflow("Wf", {});\n',
    );
    refusedNaming(fixture, "Workflow");
  });
});

describe("what an env value may be: a stand-in or plain data", () => {
  // Real Alchemy classifies a binding by its `Type` (isResourceOfType) or, for a Durable Object, by
  // `kind: "Cloudflare.DurableObject"`. A `type` field means nothing to it: such an object is
  // uploaded as a JSON text binding, so the checker records it as text and judges nothing about it.
  test("an object with a `type` is plain data, recorded as text and not judged as a resource", () => {
    const project = withWebBinding(
      '        PIPE: { type: "d1", name: "demo-app-users-production", id: "11111111-2222-3333-4444-555555555555" },',
    );
    expect(describeAll(project)).toEqual([]);
  });

  test("an object with a real Alchemy `Type` marker is refused naming the binding", () => {
    refusedNaming(
      withWebBinding(
        '        PRODDB: { Type: "Cloudflare.D1Database", databaseId: "11111111-2222-3333-4444-555555555555" },',
      ),
      "PRODDB",
    );
  });

  test("an object with a `kind` Durable Object marker is refused naming the binding", () => {
    refusedNaming(
      withWebBinding(
        '        ROOM2: { kind: "Cloudflare.DurableObject", className: "RoomDO", scriptName: "demo-app" },',
      ),
      "ROOM2",
    );
  });

  test("a Type or kind key below the top level is plain data (Alchemy reads only the top level)", () => {
    const project = withWebBinding(
      '        CFG: { list: [{ inner: { Type: "x", kind: "info" } }] },',
    );
    expect(describeAll(project).join("\n")).not.toContain("CFG");
  });

  test("a Redacted value is a secret: accepted, and not a variable", () => {
    const project = withWebBinding(
      "        TOKEN: Redacted.make('x'),",
    ); /* the fixture imports Redacted */
    expect(describeAll(project)).toEqual([]);
  });

  test("a Redacted nested below the top level is refused, saying it is accepted only whole", () => {
    const project = withWebBinding("        CFG: { token: Redacted.make('x') },");
    refusedNaming(project, "CFG");
    expect(errorsOf(project, "BL-701").join("\n")).toContain(
      "a Redacted is accepted only as a whole binding",
    );
  });

  test("an array, an object, text, a number, a boolean and null are plain data", () => {
    const project = withWebBinding(
      '        A: [1, "two", { three: [true, null] }],\n        B: { nested: { ok: 1 } },\n        C: 3.5,\n        D: null,',
    );
    expect(describeAll(project)).toEqual([]);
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
    expect(errors.join("\n")).toMatch(/BL-701: .*SELF.*Loop|BL-701: .*Loop.*SELF/);
  });

  test("the kit's Worker bound into an extra Worker from inside its own program fails closed in time", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { WEB: web } });`,
    );
    const started = Date.now();
    const errors = describeAll(project);
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(errors.join("\n")).toMatch(/BL-701: .*WEB.*"Web"/);
  });

  test("a Worker declared and dropped (never yielded or bound) is not created, as in Alchemy", () => {
    const project = beforeWebReturns(
      '    Cloudflare.Worker("Jobs", { name: "demo-app-jobs", main: "worker/index.ts", env: {} });',
    );
    expect(errorsOf(project, "BL-704").join("\n")).not.toContain("demo-app-jobs");
  });
});

describe("BL-707 against every Worker's production name", () => {
  test("a Worker that exists only in production, its namespace bound by a Preview", () => {
    const project = withWebBinding(
      '        JOB: Cloudflare.DurableObject("CronDO", { scriptName: "demo-app-cron" }),',
      '    if (!preview) yield* Cloudflare.Worker("Cron", { name: "demo-app-cron", main: "worker/index.ts", env: {} });',
    );
    expect(errorsOf(project, "BL-707").join("\n")).toContain("JOB");
  });

  test("a Worker reached only through env in production, its namespace bound by a Preview", () => {
    const project = withWebBinding(
      '        JOBS: Cloudflare.Worker("Jobs", { name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`, main: "worker/index.ts", env: {} }),\n' +
        '        JOB: Cloudflare.DurableObject("JobDO", { scriptName: "demo-app-jobs" }),',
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
    const project = withWebBinding("        PIPE: () => 1,");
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
