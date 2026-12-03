// Review probes, round 7 (pull request 9 at ff8082b). The rulings for this round: an env value is a
// stand-in the recorder made or plain data; a resource another stack owns is a real
// `Resource.ref(id, { stack, stage })`, judged by BL-602 against service.yaml `alchemy.external`
// (owner = the stack the ref names) and by BL-704 (a Preview's ref reads its own stage). The probes
// write what an honest agent would write with the real Alchemy beta.85 API; each test says what the
// rules must report. A failing test is a finding in the review report.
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
const errors = (project: FixtureProject) => allOf(project).filter((f) => f.severity === "error");
const errorsOf = (project: FixtureProject, rule: string) =>
  errors(project)
    .filter((f) => f.ruleId === rule)
    .map((f) => f.message);
const describeAll = (project: FixtureProject) =>
  errors(project).map((f) => `${f.ruleId}: ${f.message}`);

const SERVICE_REFS = [
  '        CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond", stage: pondStage }),',
  '        LAKE: yield* Cloudflare.R2.Bucket.ref("Lake", { stack: "pond", stage: pondStage }),',
  '        INGEST_QUEUE: yield* Cloudflare.Queues.Queue.ref("Ingest", { stack: "pond", stage: pondStage }),',
].join("\n");

/** The service fixture with its three refs replaced by `refs`. */
function serviceWithRefs(refs: string, beforeReturn = ""): FixtureProject {
  fixture = createFixtureProject("passing-service");
  if (refs !== SERVICE_REFS) fixture.replaceInFile("alchemy.run.ts", SERVICE_REFS, refs);
  if (beforeReturn !== "") {
    fixture.replaceInFile(
      "alchemy.run.ts",
      "    return {\n      name: preview",
      `${beforeReturn}\n    return {\n      name: preview`,
    );
  }
  return fixture;
}

/** The web fixture with an extra Worker binding `extraBinding`, `binding` listed as owned by pond. */
function webWithExtraWorkerRef(
  extraBinding: string,
  binding: string,
  webBinding = "",
): FixtureProject {
  fixture = createFixtureProject("passing-web");
  fixture.replaceInFile(
    "alchemy.run.ts",
    "    return {\n      name: preview",
    `    yield* Cloudflare.Worker("Jobs", { name: preview ? \`\${stackName}-jobs-\${stack.stage}\` : \`\${stackName}-jobs\`, main: "worker/index.ts", env: { ${extraBinding} } });\n    return {\n      name: preview`,
  );
  if (webBinding !== "") {
    fixture.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      `        DB: users,\n        ${webBinding},\n`,
    );
  }
  fixture.replaceInFile(
    "service.yaml",
    "  deploymentOwner: alchemy",
    `  deploymentOwner: alchemy\nalchemy:\n  external:\n    - binding: ${binding}\n      owner: pond`,
  );
  return fixture;
}

describe("refs: an honest Preview that leaves out stage reads its own stage", () => {
  test("control: all three refs without stage report no error", () => {
    const project = serviceWithRefs(
      [
        '        CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond" }),',
        '        LAKE: yield* Cloudflare.R2.Bucket.ref("Lake", { stack: "pond" }),',
        '        INGEST_QUEUE: yield* Cloudflare.Queues.Queue.ref("Ingest", { stack: "pond" }),',
      ].join("\n"),
    );
    expect(describeAll(project)).toEqual([]);
  });

  test('the doc\'s example (owner: shared, ref { stack: "shared" }) passes as written', () => {
    const project = serviceWithRefs(
      '        CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "shared" }),',
    );
    project.replaceInFile(
      "service.yaml",
      /alchemy:\n  external:[\s\S]*$/,
      'alchemy:\n  external:\n    - { binding: CATALOG_DB, owner: shared, reason: "The shared stack owns the catalog" }\n',
    );
    expect(describeAll(project)).toEqual([]);
  });
});

describe("refs: a Preview that reads another stage of the other stack (BL-704)", () => {
  test("a D1 ref fixed at stage prod is a BL-704 naming the binding", () => {
    const project = serviceWithRefs(
      SERVICE_REFS.replace(
        '"Catalog", { stack: "pond", stage: pondStage }',
        '"Catalog", { stack: "pond", stage: "prod" }',
      ),
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("CATALOG_DB");
  });

  test("a Queue ref fixed at stage prod is a BL-704 naming the binding", () => {
    const project = serviceWithRefs(
      SERVICE_REFS.replace(
        '"Ingest", { stack: "pond", stage: pondStage }',
        '"Ingest", { stack: "pond", stage: "prod" }',
      ),
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("INGEST_QUEUE");
  });

  test("a KV ref fixed at stage prod is a BL-704 naming the binding", () => {
    const project = serviceWithRefs(
      `${SERVICE_REFS}\n        CACHE: yield* Cloudflare.KV.Namespace.ref("Cache", { stack: "pond", stage: "prod" }),`,
    );
    project.replaceInFile(
      "service.yaml",
      "    - binding: INGEST_QUEUE\n      owner: pond\n",
      "    - binding: INGEST_QUEUE\n      owner: pond\n    - binding: CACHE\n      owner: pond\n",
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("CACHE");
  });

  test("a shared `preview` stage of the other stack is a BL-704 (not the Preview's own)", () => {
    const project = serviceWithRefs(
      SERVICE_REFS.replace(
        '"Catalog", { stack: "pond", stage: pondStage }',
        '"Catalog", { stack: "pond", stage: preview ? "preview" : "prod" }',
      ),
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("CATALOG_DB");
  });

  test("a ref at stage prod bound by an extra Worker in a Preview is a BL-704", () => {
    const project = webWithExtraWorkerRef(
      'LAKE: yield* Cloudflare.R2.Bucket.ref("Lake", { stack: "pond", stage: "prod" })',
      "LAKE",
    );
    expect(errorsOf(project, "BL-704").join("\n"), describeAll(project).join("\n")).toContain(
      "LAKE",
    );
  });
});

describe("refs: the BL-602 owner is the stack the ref names", () => {
  test("owner written with another case (Pond) is a BL-602", () => {
    const project = serviceWithRefs(SERVICE_REFS);
    project.replaceInFile(
      "service.yaml",
      "    - binding: CATALOG_DB\n      owner: pond",
      "    - binding: CATALOG_DB\n      owner: Pond",
    );
    expect(errorsOf(project, "BL-602").join("\n")).toContain("CATALOG_DB");
  });

  test("a ref naming another stack than the listed owner is a BL-602", () => {
    const project = serviceWithRefs(
      SERVICE_REFS.replace('"Catalog", { stack: "pond"', '"Catalog", { stack: "shop"'),
    );
    expect(errorsOf(project, "BL-602").join("\n")).toContain("CATALOG_DB");
  });

  test("an extra Worker binding the listed name to another stack is a BL-602", () => {
    const project = webWithExtraWorkerRef(
      'CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "shop" })',
      "CATALOG_DB",
      'CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond" })',
    );
    expect(errorsOf(project, "BL-602").join("\n"), describeAll(project).join("\n")).toContain(
      "shop",
    );
  });

  test("an extra Worker binding an unlisted ref to another stack is a BL-602", () => {
    const project = webWithExtraWorkerRef(
      'ARCHIVE: yield* Cloudflare.R2.Bucket.ref("Archive", { stack: "shop" })',
      "OTHER",
    );
    expect(errorsOf(project, "BL-602").join("\n"), describeAll(project).join("\n")).toContain(
      "ARCHIVE",
    );
  });

  test("an extra Worker binding a ref that names no stack is a BL-602", () => {
    const project = webWithExtraWorkerRef(
      'ARCHIVE: yield* Cloudflare.R2.Bucket.ref("Archive")',
      "OTHER",
    );
    expect(errorsOf(project, "BL-602").join("\n"), describeAll(project).join("\n")).toContain(
      "ARCHIVE",
    );
  });

  test("a ref under a binding name service.yaml does not list is a BL-602", () => {
    const project = serviceWithRefs(
      `${SERVICE_REFS}\n        ARCHIVE: yield* Cloudflare.R2.Bucket.ref("Archive", { stack: "pond" }),`,
    );
    expect(errorsOf(project, "BL-602").join("\n")).toContain("ARCHIVE");
  });
});

describe("Durable Objects with the real API (BL-707)", () => {
  function webWith(binding: string, beforeReturn = ""): FixtureProject {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      '        ROOM: Cloudflare.DurableObject("RoomDO"),\n',
      `        ROOM: Cloudflare.DurableObject("RoomDO"),\n${binding}\n`,
    );
    if (beforeReturn !== "") {
      fixture.replaceInFile(
        "alchemy.run.ts",
        "    return {\n      name: preview",
        `${beforeReturn}\n    return {\n      name: preview`,
      );
    }
    return fixture;
  }
  const bl707 = (project: FixtureProject) =>
    allOf(project)
      .filter((f) => f.ruleId === "BL-707" && f.severity !== "info")
      .map((f) => f.message)
      .join("\n");

  test("a Preview binding the kit Worker's production class by scriptName is a BL-707", () => {
    const project = webWith(
      '        OLDROOM: Cloudflare.DurableObject("RoomDO", { scriptName: "demo-app" }),',
    );
    expect(bl707(project)).toContain("OLDROOM");
  });

  test("className given as well (the real API's prop) is still a BL-707", () => {
    const project = webWith(
      '        OLDROOM: Cloudflare.DurableObject("Room", { className: "RoomDO", scriptName: "demo-app" }),',
    );
    expect(bl707(project)).toContain("OLDROOM");
  });

  test("a Worker that exists only in production, its class bound by scriptName in a Preview", () => {
    const project = webWith(
      '        JOB: Cloudflare.DurableObject("CronDO", { scriptName: "demo-app-cron" }),',
      '    if (!preview) yield* Cloudflare.Worker("Cron", { name: "demo-app-cron", main: "worker/index.ts", env: {} });',
    );
    expect(bl707(project)).toContain("JOB");
  });
});

describe("plain data an honest app binds (real Alchemy uploads it as JSON)", () => {
  test("a nested settings object with a `kind` key is accepted (Alchemy reads only the top-level kind)", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        BANNER: { message: { kind: "info", text: "Welcome" } },\n',
    );
    expect(describeAll(fixture)).toEqual([]);
  });
});

describe("a secret bound the way skills/add-resource says (a Redacted value)", () => {
  test("a Redacted read from the deployer's environment is accepted (Alchemy binds it as secret_text)", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      'import * as Effect from "effect/Effect";\n',
      'import * as Effect from "effect/Effect";\nimport * as Redacted from "effect/Redacted";\n',
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        API_KEY: Redacted.make(process.env.APP_API_KEY ?? ""),\n',
    );
    expect(describeAll(fixture)).toEqual([]);
  });

  test("the same through Config.Redacted (Effect 4.1.2's name) with a default is accepted", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      'import * as Effect from "effect/Effect";\n',
      'import * as Effect from "effect/Effect";\nimport * as Config from "effect/Config";\nimport * as Redacted from "effect/Redacted";\n',
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      "    return {\n      name: preview",
      '    const apiKey = yield* Effect.orDie(Config.Redacted("APP_API_KEY").pipe(Config.withDefault(Redacted.make(""))));\n    return {\n      name: preview',
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      "        DB: users,\n        API_KEY: apiKey,\n",
    );
    expect(describeAll(fixture)).toEqual([]);
  });
});

describe("refusals that must hold (obfuscation class, fail closed)", () => {
  test("Object.create over a bucket's yieldable is refused naming the binding", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "        DB: users,\n",
      '        DB: users,\n        CACHE: Object.create(Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" })),\n',
    );
    expect(errorsOf(fixture, "BL-701").join("\n")).toContain("CACHE");
  });

  test("a spread copy of a ref is refused (it carries kind)", () => {
    const project = serviceWithRefs(
      SERVICE_REFS.replace(
        'CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond", stage: pondStage })',
        'CATALOG_DB: { ...(yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond", stage: "prod" })) }',
      ),
    );
    expect(errorsOf(project, "BL-701").join("\n")).toContain("CATALOG_DB");
  });

  test("a ref to a Durable Object-less kind through Hyperdrive is refused", () => {
    const project = serviceWithRefs(
      `${SERVICE_REFS}\n        HD: yield* Cloudflare.Hyperdrive.Connection.ref("Hd", { stack: "pond", stage: "prod" }),`,
    );
    expect(errorsOf(project, "BL-701").join("\n")).toContain("HD");
  });
});
