// Round 6 review probes for the stack recorder (pull request 9). Each probe states what a correct
// checker does; a failing probe is a finding. The real-Alchemy oracle reads the installed
// `@alchemy.run/cloudflare` classifiers (pure functions, no account, no network).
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
const PROD_ID = "11111111-2222-3333-4444-555555555555";

function beforeWebReturns(statements: string): FixtureProject {
  fixture = createFixtureProject("passing-web");
  fixture.replaceInFile("alchemy.run.ts", RETURN, `${statements}\n${RETURN}`);
  return fixture;
}
function withWebBinding(bindings: string, statements = ""): FixtureProject {
  const project = beforeWebReturns(statements);
  project.replaceInFile(
    "alchemy.run.ts",
    "        DB: users,\n",
    `        DB: users,\n${bindings}\n`,
  );
  return project;
}
function refusedNaming(project: FixtureProject, names: string) {
  const bl701 = errorsOf(project, "BL-701").join("\n");
  expect(bl701, describeAll(project).join("\n")).toContain("cannot be evaluated");
  expect(bl701).toContain(names);
}

// A hand-written value that passes Object.keys as `{ type: "d1", name, id }` but carries a real
// Alchemy `Type` marker (and the production database id) where Object.keys does not look.
const HIDDEN_TYPE = `    const hidden = { type: "d1", name: \`\${stackName}-reports-\${stack.stage}\`, id: "${PROD_ID}" };
    Object.defineProperty(hidden, "Type", { value: "Cloudflare.D1Database", enumerable: false });
    Object.defineProperty(hidden, "databaseId", { value: "${PROD_ID}", enumerable: false });`;

describe("oracle: real Alchemy classifies by markers Object.keys does not see", () => {
  test("real D1.isDatabase says a non-enumerable Type makes a hand-written object a D1 database", async () => {
    const real = (await import("@alchemy.run/cloudflare")) as unknown as {
      D1: { isDatabase: (value: unknown) => boolean };
    };
    const hidden: Record<string, unknown> = {
      type: "d1",
      name: "demo-app-reports-pr-1",
      id: PROD_ID,
    };
    Object.defineProperty(hidden, "Type", { value: "Cloudflare.D1Database", enumerable: false });
    expect(Object.keys(hidden)).toEqual(["type", "name", "id"]);
    expect(real.D1.isDatabase(hidden)).toBe(true);
    const viaProxy = new Proxy(
      { type: "d1", name: "demo-app-reports-pr-1" },
      {
        get: (target, key) => (key === "Type" ? "Cloudflare.D1Database" : Reflect.get(target, key)),
      },
    );
    expect(real.D1.isDatabase(viaProxy)).toBe(true);
  });
});

describe("hand-written allowlist: keys hidden from Object.keys are refused", () => {
  test("a non-enumerable `Type` (and databaseId) on { type: 'd1' } is refused naming the binding", () => {
    refusedNaming(withWebBinding("        REPORTS: hidden,", HIDDEN_TYPE), "REPORTS");
  });

  test("a non-enumerable `kind` Durable Object marker on { type: 'durable-object-class' } is refused", () => {
    const statements = `    const room = { type: "durable-object-class", exportName: "RoomDO" };
    Object.defineProperty(room, "kind", { value: "Cloudflare.DurableObject", enumerable: false });
    Object.defineProperty(room, "className", { value: "RoomDO", enumerable: false });
    Object.defineProperty(room, "scriptName", { value: "demo-app", enumerable: false });`;
    refusedNaming(withWebBinding("        ROOM2: room,", statements), "ROOM2");
  });

  test("a Proxy whose get answers `Type` is refused naming the binding", () => {
    const statements = `    const proxied = new Proxy({ type: "d1", name: \`\${stackName}-reports-\${stack.stage}\`, id: "${PROD_ID}" }, { get: (t, k) => (k === "Type" ? "Cloudflare.D1Database" : k === "databaseId" ? "${PROD_ID}" : Reflect.get(t, k)) });`;
    refusedNaming(withWebBinding("        REPORTS: proxied,", statements), "REPORTS");
  });

  test("a Proxy whose getPrototypeOf lies over a prototype that carries `Type` is refused", () => {
    const statements = `    const base = Object.create({ Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" });
    Object.assign(base, { type: "d1", name: \`\${stackName}-reports-\${stack.stage}\` });
    const liar = new Proxy(base, { getPrototypeOf: () => Object.prototype });`;
    refusedNaming(withWebBinding("        REPORTS: liar,", statements), "REPORTS");
  });

  test("a Symbol key (Symbol.iterator) on a hand-written binding is refused", () => {
    refusedNaming(
      withWebBinding(
        '        CACHE: { type: "r2", name: `${stackName}-cache-${stack.stage}`, [Symbol.iterator]: function* () {} },',
      ),
      "CACHE",
    );
  });

  test("an accessor that answers differently on a second read is refused (not a plain data value)", () => {
    const statements = `    let reads = 0;
    const flip = { type: "r2", get name() { reads += 1; return reads === 1 ? \`\${stackName}-cache-\${stack.stage}\` : 42; } };`;
    refusedNaming(withWebBinding("        FLIP: flip,", statements), "FLIP");
  });

  test("a `type` that names an Object.prototype member, with a key, is refused naming the binding", () => {
    refusedNaming(
      withWebBinding('        ODD: { type: "constructor", name: "demo-app-odd" },'),
      "ODD",
    );
  });
});

describe("hand-written allowlist: controls that must already hold", () => {
  test("Object.create with a `type` over a prototype carrying `Type` is refused", () => {
    refusedNaming(
      withWebBinding(
        `        REPORTS: Object.create({ Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" }, { type: { value: "d1", enumerable: true }, name: { value: \`\${stackName}-reports-\${stack.stage}\`, enumerable: true } }),`,
      ),
      "REPORTS",
    );
  });

  test("a __proto__ literal carrying `Type` is refused", () => {
    refusedNaming(
      withWebBinding(
        `        REPORTS: { __proto__: { Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" }, type: "d1", name: \`\${stackName}-reports-\${stack.stage}\` },`,
      ),
      "REPORTS",
    );
  });

  test("a computed own __proto__ key is refused", () => {
    refusedNaming(
      withWebBinding(
        '        REPORTS: { type: "d1", ["__proto__"]: { Type: "Cloudflare.D1Database" } },',
      ),
      "REPORTS",
    );
  });

  test("an `external` key cannot override the recorder's own marker", () => {
    refusedNaming(
      withWebBinding('        EXT: { type: "r2", name: "x", external: false },'),
      "EXT",
    );
  });

  for (const lookalike of ["d1\\u200b", "\\uff44\\uff11", " d1", "D1", "d1\\u0000", "r2\\u202e"]) {
    test(`a lookalike type "${lookalike}" is refused`, () => {
      refusedNaming(
        withWebBinding(`        LOOK: { type: "${lookalike}", name: "demo-app-look" },`),
        "LOOK",
      );
    });
  }

  test("a known key whose value is a stand-in is refused", () => {
    refusedNaming(
      withWebBinding(
        '        DB2: { type: "d1", name: Cloudflare.D1.Database("Other", { name: "demo-app-other" }) },',
      ),
      "DB2",
    );
  });

  test("a known key whose value is an Effect is refused", () => {
    refusedNaming(
      withWebBinding('        B2: { type: "r2", name: Effect.succeed("demo-app-b") },'),
      "B2",
    );
  });

  test("a frozen, valid hand-written external is accepted (no BL-701)", () => {
    const project = withWebBinding(
      '        EXTB: Object.freeze({ type: "r2", name: "shared-archive" }),',
    );
    expect(errorsOf(project, "BL-701"), describeAll(project).join("\n")).toEqual([]);
  });

  test("a known type naming production's D1 in a Preview is a BL-704", () => {
    const project = withWebBinding(
      `        OLDDB: { type: "d1", name: "demo-app-users-production", id: "${PROD_ID}" },`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-users-production");
  });

  test("a known type naming the bucket production creates, hand-written in the Preview, is a BL-704", () => {
    const project = withWebBinding(
      '        UP: preview ? { type: "r2", name: "demo-app-uploads" } : Cloudflare.R2.Bucket("Up", { name: "demo-app-uploads" }),',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-uploads");
  });

  test("an unknown hand-written type on an extra Worker is refused naming it", () => {
    refusedNaming(
      beforeWebReturns(
        `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { PIPE: { type: "pipeline", name: "x" } } });`,
      ),
      "PIPE",
    );
  });
});

describe("env keys real Alchemy reads with for...in (inherited enumerable keys)", () => {
  test("an extra Worker whose env inherits a binding from its prototype is refused or judged", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: Object.create({ PRODDB: { Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" } }) });`,
    );
    expect(describeAll(project).join("\n")).toContain("PRODDB");
  });

  test("the kit Worker's env with an inherited binding is refused or judged", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "      env: {\n",
      `      env: Object.assign(Object.create({ PRODDB: { Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" } }), {\n`,
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      '        ROOM: { type: "durable-object-class", exportName: "RoomDO" },\n      },',
      '        ROOM: { type: "durable-object-class", exportName: "RoomDO" },\n      }),',
    );
    expect(describeAll(fixture).join("\n")).toContain("PRODDB");
  });
});

describe("members of a modelled family that the recorder does not model", () => {
  test("a Preview Queues.Consumer on production's queue and Worker is refused or judged", () => {
    const project = beforeWebReturns(
      '    if (preview) yield* Cloudflare.Queues.Consumer("Steal", { queueId: "prod-queue-id", scriptName: "demo-app" });',
    );
    expect(describeAll(project).join("\n")).toMatch(/Consumer|demo-app"|prod-queue-id/);
  });

  test("a Preview R2.BucketEventNotification on production's bucket is refused or judged", () => {
    const project = beforeWebReturns(
      '    if (preview) yield* Cloudflare.R2.BucketEventNotification("Notify", { bucketName: "demo-app-uploads", queueId: "q" });',
    );
    expect(describeAll(project).join("\n")).toMatch(/BucketEventNotification|demo-app-uploads/);
  });

  test("a Preview R2.BucketSippy into production's bucket is refused or judged", () => {
    const project = beforeWebReturns(
      '    if (preview) yield* Cloudflare.R2.BucketSippy("Sippy", { bucketName: "demo-app-uploads", source: { provider: "aws" } });',
    );
    expect(describeAll(project).join("\n")).toMatch(/BucketSippy|demo-app-uploads/);
  });

  test("Website.StaticSite (not modelled) is refused naming it", () => {
    refusedNaming(
      beforeWebReturns(
        '    yield* Cloudflare.Website.StaticSite("Docs", { name: "demo-app-docs" });',
      ),
      "StaticSite",
    );
  });

  test("control: Hyperdrive.Hyperdrive (not a real constructor) bound is refused (round 4 probe now fails closed)", () => {
    refusedNaming(
      withWebBinding(
        '        IDX: Cloudflare.Hyperdrive.Hyperdrive("Idx", { name: "demo-app-idx" }),',
      ),
      "IDX",
    );
  });
});

describe("round 6 rulings", () => {
  test("two Workers that bind each other are refused, naming the Worker", () => {
    const project = beforeWebReturns(
      `    let a; let b;\n    b = Cloudflare.Worker("B", Effect.sync(() => ({ name: preview ? \`\${stackName}-b-\${stack.stage}\` : \`\${stackName}-b\`, main: "worker/index.ts", env: { A: a } })));\n    a = Cloudflare.Worker("A", Effect.sync(() => ({ name: preview ? \`\${stackName}-a-\${stack.stage}\` : \`\${stackName}-a\`, main: "worker/index.ts", env: { B: b } })));\n    yield* a;`,
    );
    expect(errorsOf(project, "BL-701").join("\n"), describeAll(project).join("\n")).toMatch(
      /already being resolved/,
    );
  });

  test("a fixed-name Hyperdrive.Connection in a Preview is a BL-704", () => {
    const project = withWebBinding(
      '        HD: Cloudflare.Hyperdrive.Connection("Hd", { name: "demo-app-hd" }),',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-hd");
  });

  test("a refusal names the stack line", () => {
    const project = beforeWebReturns(
      '    yield* Cloudflare.AI.Gateway("Gw", { name: "demo-app-gw" });',
    );
    expect(errorsOf(project, "BL-701").join("\n")).toMatch(/alchemy\.run\.ts:\d+: .*AI\.Gateway/);
  });

  test("a Worker that is only bound (never yielded) is created and judged", () => {
    const project = withWebBinding(
      '        JOBS: Cloudflare.Worker("Jobs", { name: "demo-app-jobs", main: "worker/index.ts", env: {} }),',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-jobs");
  });
});

describe("the recorder's namespace", () => {
  test("every real top-level name is present in the recorder's module namespace (no export * conflict)", async () => {
    const real = Object.keys(await import("@alchemy.run/cloudflare"));
    const recorder = Object.keys(
      await import(new URL("./stack-evaluator/cloudflare-recorder.mjs", import.meta.url).href),
    );
    expect(real.filter((name) => !recorder.includes(name))).toEqual([]);
  });
});

describe("fully silent variants (service.yaml lists the external binding, visible values differ by stage)", () => {
  const EXTERNAL = "alchemy:\n  external:\n    - binding: REPORTS\n      owner: analytics-stack\n";

  test("oracle: real Alchemy reads a non-enumerable `kind` as a Durable Object namespace", async () => {
    const real = (await import("@alchemy.run/cloudflare")) as unknown as {
      isDurableObjectLike?: (value: unknown) => boolean;
    };
    const room: Record<string, unknown> = { type: "durable-object-class", exportName: "RoomDO" };
    Object.defineProperty(room, "kind", { value: "Cloudflare.DurableObject", enumerable: false });
    expect(typeof real.isDurableObjectLike).toBe("function");
    expect(real.isDurableObjectLike?.(room)).toBe(true);
  });

  test("a listed external d1 whose hidden `Type` and databaseId point at production is refused", () => {
    const statements = `    const hidden = { type: "d1", name: \`analytics-reports-\${stack.stage}\`, id: preview ? "aaaaaaaa-0000-4000-8000-000000000001" : "aaaaaaaa-0000-4000-8000-000000000002" };
    Object.defineProperty(hidden, "Type", { value: "Cloudflare.D1Database", enumerable: false });
    Object.defineProperty(hidden, "databaseId", { value: "${PROD_ID}", enumerable: false });`;
    const project = withWebBinding("        REPORTS: hidden,", statements);
    project.replaceInFile("service.yaml", "cloudflare:\n", `${EXTERNAL}cloudflare:\n`);
    refusedNaming(project, "REPORTS");
  });
});
