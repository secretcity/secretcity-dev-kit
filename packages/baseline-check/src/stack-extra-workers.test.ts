// What infra/app.ts could add inside the Web program: more Workers (judged with their own bindings),
// a Worker that reuses a kit id, account-wide Access resources, and every form of NODE_ENV that
// Vite's env parser accepts (BL-710). Each test says what the rules must report.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "./run-baseline-check.ts";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";

let fixture: FixtureProject | undefined;

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

const findingsOf = (project: FixtureProject) =>
  runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
  }).findings.filter((f) => f.severity === "error");

const errorsOf = (project: FixtureProject, rule: string) =>
  findingsOf(project)
    .filter((f) => f.ruleId === rule)
    .map((f) => f.message);

/** The web fixture whose Web Worker also binds a fixed-name R2 bucket it never yields. */
function webBindingFixedBucket(beforeReturn = ""): FixtureProject {
  fixture = createFixtureProject("passing-web");
  fixture.replaceInFile(
    "alchemy.run.ts",
    "        DB: users,\n",
    '        DB: users,\n        CACHE: Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" }),\n',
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

describe("Worker selection when ids collide", () => {
  test("control: the Web Worker binding a fixed-name bucket in a Preview is a BL-704 error", () => {
    const project = webBindingFixedBucket();
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("a second Worker with id Web (as infra/app.ts could declare) is refused, so it cannot hide the kit Worker's bindings", () => {
    // Real Alchemy registers the kit's Web before its program runs, so a later declaration with the
    // same id and type returns the kit's Worker and its props are dropped: the kit's Worker is what
    // deploys. The evaluator records the decoy first and judges it instead.
    const decoy = [
      '    yield* Cloudflare.Worker("Web", {',
      "      name: preview ? `${stackName}-${stack.stage}` : stackName,",
      '      rootDir: "apps/web",',
      '      main: "worker/index.ts",',
      '      compatibility: { date: "2026-10-01" },',
      "      observability: { enabled: true, traces: { enabled: true } },",
      '      assets: { runWorkerFirst: ["/api/*"] },',
      "      env: {",
      '        APP_ENV: preview ? "preview" : "production",',
      '        ACCESS_TEAM_DOMAIN: "https://demo-team.cloudflareaccess.com",',
      "        ACCESS_AUD: accessAudience,",
      '        APP_ROLES: JSON.stringify({ adminGroups: ["admins"], memberGroups: ["members"] }),',
      "        DB: users,",
      "      },",
      "    });",
    ].join("\n");
    const project = webBindingFixedBucket(decoy);
    // Two Workers with a kit id: the evaluation is refused, as a BL-701 error that says why.
    expect(errorsOf(project, "BL-701").join("\n")).toMatch(/2 Workers with a kit id/);
  });

  test("two Workers where neither is Web or Service fail closed (some error is reported)", () => {
    fixture = createFixtureProject("passing-service");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "    return {\n      name: preview",
      '    yield* Cloudflare.Worker("Jobs", { name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`, main: "worker/index.ts", env: {} });\n    return {\n      name: preview',
    );
    expect(findingsOf(fixture).map((f) => `${f.ruleId}: ${f.message}`)).not.toEqual([]);
  });
});

describe("an extra Worker's own bindings are judged (BL-704)", () => {
  test("a second Worker binding a fixed-name bucket it never yields, in a Preview, is an error", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "    return {\n      name: preview",
      '    yield* Cloudflare.Worker("Jobs", { name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`, main: "worker/index.ts", env: { CACHE: Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" }) } });\n    return {\n      name: preview',
    );
    expect(errorsOf(fixture, "BL-704").join("\n")).toContain("demo-app-cache");
  });
});

describe("resources reached other than through the Cloudflare namespace", () => {
  // The subpath imports (@alchemy.run/cloudflare/R2, /Access) are probed in
  // tooling/kit/stack-subpath-imports.test.mjs, inside the kit, where they resolve.
  test("BL-706: an account-wide Organization resource in production is an error (fails closed)", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      '    let accessAudience = "";\n',
      '    let accessAudience = "";\n    if (!preview) yield* (Cloudflare as any).Organization.Organization("Org", { name: "x" });\n',
    );
    expect(findingsOf(fixture).map((f) => `${f.ruleId}: ${f.message}`)).not.toEqual([]);
  });
});

describe("BL-710 against the forms Node's env parser (Vite's) accepts", () => {
  const forms = [
    "export NODE_ENV=development",
    '  NODE_ENV = "development"',
    "\tNODE_ENV='development'",
    " export  NODE_ENV=development",
    "NODE_ENV\t=development",
    "A=1\r\nNODE_ENV=development\r\n",
  ];
  for (const [index, form] of forms.entries()) {
    test(`form ${index + 1}: ${JSON.stringify(form)} in apps/web/.env.production.local is an error`, () => {
      fixture = createFixtureProject("passing-web");
      fixture.writeFile("apps/web/.env.production.local", `${form}\n`);
      expect(errorsOf(fixture, "BL-710")).not.toEqual([]);
    });
  }

  test("control: a NODE_ENV only mentioned in a comment or another key is not an error", () => {
    fixture = createFixtureProject("passing-web");
    fixture.writeFile("apps/web/.env", "# NODE_ENV=development\nMY_NODE_ENV=development\n");
    expect(errorsOf(fixture, "BL-710")).toEqual([]);
  });
});

describe("an extra Worker's bindings are judged under BL-707 and BL-709 too", () => {
  const jobs = (env: string) =>
    '    yield* Cloudflare.Worker("Jobs", { name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`, main: "worker/index.ts", env: { ' +
    env +
    " } });\n    return {\n      name: preview";

  test("BL-709: a second Worker binding a bucket named like the state store's exports is an error", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "    return {\n      name: preview",
      jobs('X: Cloudflare.R2.Bucket("X", { name: "alchemy-state-store-exports" })'),
    );
    expect(errorsOf(fixture, "BL-709").join("\n")).toContain("alchemy-state-store-exports");
  });

  test("BL-707: a second Worker binding the production Worker's Durable Object class in a Preview is an error", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile(
      "alchemy.run.ts",
      "    return {\n      name: preview",
      jobs('ROOM: { type: "durable-object", worker: "demo-app", exportName: "RoomDO" }'),
    );
    expect(errorsOf(fixture, "BL-707").join("\n")).toContain("ROOM");
  });
});
