// What an env value may be: a stand-in the recorder made, or plain data read once into a snapshot.
// Real Alchemy classifies a binding by a `Type` or `kind` marker, wherever it hides (a key
// Object.keys does not list, a Proxy, an inherited key); the checker refuses all of them, naming the
// binding. The oracle tests read the installed `@alchemy.run/cloudflare` classifiers (pure
// functions, no account, no network) to show why.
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

const HIDDEN_TYPE = `    const hidden = { type: "d1", name: \`\${stackName}-reports-\${stack.stage}\`, id: "${PROD_ID}" };
    Object.defineProperty(hidden, "Type", { value: "Cloudflare.D1Database", enumerable: false });
    Object.defineProperty(hidden, "databaseId", { value: "${PROD_ID}", enumerable: false });`;

describe("oracle: real Alchemy classifies by markers Object.keys does not see", () => {
  test("real D1.isDatabase says a non-enumerable Type makes an object a D1 database", async () => {
    const real = (await import("@alchemy.run/cloudflare")) as unknown as {
      D1: { isDatabase: (value: unknown) => boolean };
    };
    const hidden: Record<string, unknown> = { type: "d1", name: "demo-app-reports-pr-1" };
    Object.defineProperty(hidden, "Type", { value: "Cloudflare.D1Database", enumerable: false });
    expect(Object.keys(hidden)).toEqual(["type", "name"]);
    expect(real.D1.isDatabase(hidden)).toBe(true);
    const viaProxy = new Proxy(
      { type: "d1" },
      {
        get: (target, key) => (key === "Type" ? "Cloudflare.D1Database" : Reflect.get(target, key)),
      },
    );
    expect(real.D1.isDatabase(viaProxy)).toBe(true);
  });

  test("real Alchemy reads a lowercase `type` as nothing: only `Type` or `kind` classify", async () => {
    const real = (await import("@alchemy.run/cloudflare")) as unknown as {
      D1: { isDatabase: (value: unknown) => boolean };
      isDurableObjectLike?: (value: unknown) => boolean;
    };
    expect(real.D1.isDatabase({ type: "d1", name: "x", id: PROD_ID })).toBe(false);
    expect(real.isDurableObjectLike?.({ type: "durable-object", worker: "x" })).toBe(false);
  });
});

describe("plain data is read once, against one snapshot", () => {
  test("a non-enumerable `Type` (and databaseId) on an object is refused naming the binding", () => {
    refusedNaming(withWebBinding("        REPORTS: hidden,", HIDDEN_TYPE), "REPORTS");
  });

  test("a non-enumerable `kind` Durable Object marker is refused", () => {
    const statements = `    const room = { exportName: "RoomDO" };
    Object.defineProperty(room, "kind", { value: "Cloudflare.DurableObject", enumerable: false });`;
    refusedNaming(withWebBinding("        ROOM2: room,", statements), "ROOM2");
  });

  test("a Proxy whose get answers `Type` is refused naming the binding", () => {
    const statements = `    const proxied = new Proxy({ name: "x" }, { get: (t, k) => (k === "Type" ? "Cloudflare.D1Database" : Reflect.get(t, k)) });`;
    refusedNaming(withWebBinding("        REPORTS: proxied,", statements), "REPORTS");
  });

  test("a Proxy whose getPrototypeOf lies over a prototype that carries `Type` is refused", () => {
    const statements = `    const base = Object.create({ Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" });
    const liar = new Proxy(base, { getPrototypeOf: () => Object.prototype });`;
    refusedNaming(withWebBinding("        REPORTS: liar,", statements), "REPORTS");
  });

  test("a Symbol key on an object is refused", () => {
    refusedNaming(
      withWebBinding("        CACHE: { name: 'x', [Symbol.iterator]: function* () {} },"),
      "CACHE",
    );
  });

  test("an accessor is refused (a second read could answer differently)", () => {
    const statements = `    let reads = 0;
    const flip = { get name() { reads += 1; return reads === 1 ? "a" : 42; } };`;
    refusedNaming(withWebBinding("        FLIP: flip,", statements), "FLIP");
  });

  test("an object over a prototype carrying `Type` is refused", () => {
    refusedNaming(
      withWebBinding(
        `        REPORTS: Object.create({ Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" }, { name: { value: "x", enumerable: true } }),`,
      ),
      "REPORTS",
    );
  });

  test("a __proto__ literal carrying `Type` is refused", () => {
    refusedNaming(
      withWebBinding(
        `        REPORTS: { __proto__: { Type: "Cloudflare.D1Database", databaseId: "${PROD_ID}" }, name: "x" },`,
      ),
      "REPORTS",
    );
  });

  test("a computed own __proto__ key holding a marker is refused", () => {
    refusedNaming(
      withWebBinding('        REPORTS: { ["__proto__"]: { Type: "Cloudflare.D1Database" } },'),
      "REPORTS",
    );
  });

  test("a frozen object of plain data is accepted", () => {
    const project = withWebBinding(
      "        FROZEN: Object.freeze({ list: Object.freeze([1, 2]) }),",
    );
    expect(describeAll(project)).toEqual([]);
  });

  test("data nested past the depth cap is refused", () => {
    const deep = `${"{ a: ".repeat(10)}1${" }".repeat(10)}`;
    refusedNaming(withWebBinding(`        DEEP: ${deep},`), "DEEP");
  });

  test("a function, a bigint, a Date and a Map are refused", () => {
    for (const [name, value] of [
      ["FN", "() => 1"],
      ["BIG", "10n"],
      ["DATE", "new Date(0)"],
      ["MAP", "new Map()"],
    ] as const) {
      refusedNaming(withWebBinding(`        ${name}: ${value},`), name);
      fixture?.dispose();
    }
  });

  test("a stand-in as the value of a key in plain data is refused", () => {
    refusedNaming(
      withWebBinding(
        '        DB2: { name: Cloudflare.D1.Database("Other", { name: "demo-app-other" }) },',
      ),
      "DB2",
    );
  });
});

describe("the env object itself gets the same checks, on every Worker", () => {
  test("an extra Worker whose env inherits a binding from its prototype is refused, naming it", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: Object.create({ PRODDB: "x" }) });`,
    );
    expect(describeAll(project).join("\n")).toContain("PRODDB");
  });

  test("the kit Worker's env with an inherited binding is refused, naming it", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "      env: {\n",
      `      env: Object.assign(Object.create({ PRODDB: "x" }), {\n`,
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      '        ROOM: Cloudflare.DurableObject("RoomDO"),\n      },',
      '        ROOM: Cloudflare.DurableObject("RoomDO"),\n      }),',
    );
    expect(describeAll(fixture).join("\n")).toContain("PRODDB");
  });

  test("an env that is a Proxy, has a symbol key, an accessor or a hidden key is refused", () => {
    for (const env of [
      "new Proxy({}, {})",
      "{ [Symbol.iterator]: 1 }",
      "{ get A() { return 1; } }",
      "Object.defineProperty({}, 'H', { value: 1, enumerable: false })",
      '{ Type: "Cloudflare.D1Database" }',
    ]) {
      const project = beforeWebReturns(
        `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: ${env} });`,
      );
      expect(errorsOf(project, "BL-701").join("\n"), env).toContain("cannot be evaluated");
      project.dispose();
      fixture = undefined;
    }
  });
});

describe("families: only the modelled constructors, every other member refuses", () => {
  test("a Preview Queues.Consumer is refused, naming Queues.Consumer", () => {
    refusedNaming(
      beforeWebReturns(
        '    if (preview) yield* Cloudflare.Queues.Consumer("Steal", { queueId: "prod-queue-id", scriptName: "demo-app" });',
      ),
      "Queues.Consumer",
    );
  });

  test("a Preview R2.BucketEventNotification is refused, naming it", () => {
    refusedNaming(
      beforeWebReturns(
        '    if (preview) yield* Cloudflare.R2.BucketEventNotification("Notify", { bucketName: "demo-app-uploads", queueId: "q" });',
      ),
      "R2.BucketEventNotification",
    );
  });

  test("a Preview R2.BucketSippy is refused, naming it", () => {
    refusedNaming(
      beforeWebReturns(
        '    if (preview) yield* Cloudflare.R2.BucketSippy("Sippy", { bucketName: "demo-app-uploads", source: { provider: "aws" } });',
      ),
      "R2.BucketSippy",
    );
  });

  test("Website.StaticSite is refused, naming it", () => {
    refusedNaming(
      beforeWebReturns(
        '    yield* Cloudflare.Website.StaticSite("Docs", { name: "demo-app-docs" });',
      ),
      "StaticSite",
    );
  });

  test("Hyperdrive.Hyperdrive (not a real constructor) is refused, naming it", () => {
    refusedNaming(
      withWebBinding(
        '        IDX: Cloudflare.Hyperdrive.Hyperdrive("Idx", { name: "demo-app-idx" }),',
      ),
      "Hyperdrive.Hyperdrive",
    );
  });

  test("a fixed-name Hyperdrive.Connection in a Preview is a BL-704", () => {
    const project = withWebBinding(
      '        HD: Cloudflare.Hyperdrive.Connection("Hd", { name: "demo-app-hd" }),',
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-hd");
  });
});

describe("Workers", () => {
  test("two Workers that bind each other are refused, naming the Worker", () => {
    const project = beforeWebReturns(
      `    let a; let b;\n    b = Cloudflare.Worker("B", Effect.sync(() => ({ name: preview ? \`\${stackName}-b-\${stack.stage}\` : \`\${stackName}-b\`, main: "worker/index.ts", env: { A: a } })));\n    a = Cloudflare.Worker("A", Effect.sync(() => ({ name: preview ? \`\${stackName}-a-\${stack.stage}\` : \`\${stackName}-a\`, main: "worker/index.ts", env: { B: b } })));\n    yield* a;`,
    );
    expect(errorsOf(project, "BL-701").join("\n"), describeAll(project).join("\n")).toMatch(
      /already being resolved/,
    );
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
  test("every real top-level name is present in the recorder's module namespace", async () => {
    const real = Object.keys(await import("@alchemy.run/cloudflare"));
    const recorder = Object.keys(
      await import(new URL("./stack-evaluator/cloudflare-recorder.mjs", import.meta.url).href),
    );
    expect(real.filter((name) => !recorder.includes(name))).toEqual([]);
  });
});

describe("refs to resources another stack owns", () => {
  test("a ref to a kind the checker cannot judge (Vectorize.Index) is refused, naming the binding", () => {
    refusedNaming(
      withWebBinding(
        '        IDX: yield* Cloudflare.Vectorize.Index.ref("Idx", { stack: "other" }),',
      ),
      "IDX",
    );
  });

  test("a ref that names no stack is a BL-602 error", () => {
    const project = withWebBinding('        FILES: yield* Cloudflare.R2.Bucket.ref("Files"),');
    expect(errorsOf(project, "BL-602").join("\n")).toContain('stack "(none)"');
  });

  test("a ref that is bound without being yielded is refused", () => {
    refusedNaming(
      withWebBinding('        FILES: Cloudflare.R2.Bucket.ref("Files", { stack: "other" }),'),
      "FILES",
    );
  });
});
