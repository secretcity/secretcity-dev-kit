// What the stack creates is judged whether or not the program yields or binds it: Workers reached
// only through another Worker's env, Vectorize and Hyperdrive, extra Workers' Durable Objects, and
// ids that look like the kit's. Each edit is something infra/app.ts could add inside the Web
// program (its env is spread into Web's env, and it may declare and yield Workers).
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

const RETURN = "    return {\n      name: preview";
const STAGED_JOBS_NAME = "name: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`";

/** Inserts statements into the Web program just before it returns its props. */
function beforeWebReturns(statements: string): FixtureProject {
  fixture = createFixtureProject("passing-web");
  fixture.replaceInFile("alchemy.run.ts", RETURN, `${statements}\n${RETURN}`);
  return fixture;
}

/** Adds bindings to the Web Worker's own env (what infra/app.ts's env becomes). */
function webBinds(project: FixtureProject, bindings: string): void {
  project.replaceInFile(
    "alchemy.run.ts",
    "        DB: users,\n",
    `        DB: users,\n${bindings}\n`,
  );
}

const FIXED_CACHE = 'Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache" })';

describe("an extra Worker's bindings reached other ways", () => {
  test("env passed through a variable", () => {
    const project = beforeWebReturns(
      `    const jobsEnv = { CACHE: ${FIXED_CACHE} };\n` +
        `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: jobsEnv });`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("env built with a spread", () => {
    const project = beforeWebReturns(
      `    const shared = { CACHE: ${FIXED_CACHE} };\n` +
        `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { ...shared, MODE: "x" } });`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("props given as an Effect held in a variable", () => {
    const project = beforeWebReturns(
      `    const jobsProps = Effect.succeed({ ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { CACHE: ${FIXED_CACHE} } });\n` +
        `    yield* Cloudflare.Worker("Jobs", jobsProps);`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("a bucket declared in another module", () => {
    fixture = createFixtureProject("passing-web");
    fixture.writeFile(
      "infra/shared.ts",
      `import * as Cloudflare from "@alchemy.run/cloudflare";\nexport const cache = ${FIXED_CACHE};\n`,
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      'import * as Effect from "effect/Effect";\n',
      'import * as Effect from "effect/Effect";\nimport { cache } from "./infra/shared.ts";\n',
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      RETURN,
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { CACHE: cache } });\n${RETURN}`,
    );
    expect(errorsOf(fixture, "BL-704").join("\n")).toContain("demo-app-cache");
  });

  test("a whole extra Worker declared in another module and yielded in the Web program", () => {
    fixture = createFixtureProject("passing-web");
    fixture.writeFile(
      "infra/jobs.ts",
      [
        'import * as Cloudflare from "@alchemy.run/cloudflare";',
        `export const jobs = Cloudflare.Worker("Jobs", { name: "demo-app-jobs", main: "worker/index.ts", env: { CACHE: ${FIXED_CACHE} } });`,
        "",
      ].join("\n"),
    );
    fixture.replaceInFile(
      "alchemy.run.ts",
      'import * as Effect from "effect/Effect";\n',
      'import * as Effect from "effect/Effect";\nimport { jobs } from "./infra/jobs.ts";\n',
    );
    fixture.replaceInFile("alchemy.run.ts", RETURN, `    yield* jobs;\n${RETURN}`);
    const messages = errorsOf(fixture, "BL-704").join("\n");
    expect(messages).toContain("demo-app-jobs");
    expect(messages).toContain("demo-app-cache");
  });

  test("an extra Worker never yielded, bound into Web's env as a service binding (Alchemy creates what a Worker binds)", () => {
    fixture = createFixtureProject("passing-web");
    webBinds(
      fixture,
      `        JOBS: Cloudflare.Worker("Jobs", { name: "demo-app-jobs", main: "worker/index.ts", env: { CACHE: ${FIXED_CACHE} } }),`,
    );
    // Fails closed is enough: either the Worker and its bucket are judged, or the check errs.
    const errors = findingsOf(fixture).map((f) => `${f.ruleId}: ${f.message}`);
    expect(errors).not.toEqual([]);
  });
});

describe("ids that look like the kit's", () => {
  const decoy = (id: string, env: string) =>
    `    yield* Cloudflare.Worker(${JSON.stringify(id)}, { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { ${env} } });`;

  for (const id of ["web", "Web ", "Wеb", " Web", "WEB", "Web​"]) {
    test(`a decoy with id ${JSON.stringify(id)} does not hide Web's fixed-name bucket`, () => {
      const project = beforeWebReturns(decoy(id, ""));
      webBinds(project, `        CACHE: ${FIXED_CACHE},`);
      expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
    });

    test(`a decoy with id ${JSON.stringify(id)} has its own bindings judged`, () => {
      const project = beforeWebReturns(decoy(id, `CACHE: ${FIXED_CACHE}`));
      expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-cache");
    });
  }

  test("control: the kit's Worker yielded twice by the stack (one resource in Alchemy) is not refused", () => {
    fixture = createFixtureProject("passing-web");
    fixture.replaceInFile("alchemy.run.ts", "  yield* web;\n", "  yield* web;\n  yield* web;\n");
    expect(findingsOf(fixture).map((f) => `${f.ruleId}: ${f.message}`)).toEqual([]);
  });
});

describe("an extra Worker and Web's D1", () => {
  test("control: an extra Worker binding Web's own stage-named D1 by reference is not an error", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { DB: users } });`,
    );
    expect(findingsOf(project).map((f) => `${f.ruleId}: ${f.message}`)).toEqual([]);
  });

  test("an extra Worker binding production's D1 by the kit's id in a Preview is an error", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { DB: Cloudflare.D1.Database("Users", { name: \`\${stackName}-users-production\` }) } });`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-users-production");
  });

  test("an extra Worker binding production's D1 as an external binding in a Preview is an error", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { DB: { type: "d1", name: "demo-app-users-production", id: "11111111-2222-3333-4444-555555555555" } } });`,
    );
    expect(errorsOf(project, "BL-704").join("\n")).toContain("demo-app-users-production");
  });
});

describe("Durable Objects hosted by an extra Worker (BL-707)", () => {
  const jobsWorker = `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: {} });`;

  test("Web binding the extra Worker's production namespace in a Preview is an error", () => {
    const project = beforeWebReturns(jobsWorker);
    webBinds(
      project,
      '        JOB: { type: "durable-object", worker: "demo-app-jobs", exportName: "JobDO" },',
    );
    expect(errorsOf(project, "BL-707").join("\n")).toContain("JOB");
  });

  test("the extra Worker binding its own production namespace in a Preview is an error", () => {
    const project = beforeWebReturns(
      `    yield* Cloudflare.Worker("Jobs", { ${STAGED_JOBS_NAME}, main: "worker/index.ts", env: { JOB: { type: "durable-object", worker: "demo-app-jobs", exportName: "JobDO" } } });`,
    );
    expect(errorsOf(project, "BL-707").join("\n")).toContain("JOB");
  });

  test("control: Web binding the extra Worker's namespace by its stage name is not an error", () => {
    const project = beforeWebReturns(jobsWorker);
    webBinds(
      project,
      '        JOB: { type: "durable-object", worker: preview ? `${stackName}-jobs-${stack.stage}` : `${stackName}-jobs`, exportName: "JobDO" },',
    );
    expect(errorsOf(project, "BL-707")).toEqual([]);
  });
});

describe("other recorded families bound without being yielded", () => {
  for (const [family, kind] of [
    ["Vectorize", "Index"],
    ["Hyperdrive", "Hyperdrive"],
  ]) {
    test(`a fixed-name ${family}.${kind} bound by Web in a Preview is an error`, () => {
      fixture = createFixtureProject("passing-web");
      webBinds(
        fixture,
        `        IDX: Cloudflare.${family}.${kind}("Idx", { name: "demo-app-idx" }),`,
      );
      expect(errorsOf(fixture, "BL-704").join("\n")).toContain("demo-app-idx");
    });
  }
});

describe("the evaluator fails closed on what it cannot classify", () => {
  test("a bound resource of a kind it does not know is a BL-701 error that names it", () => {
    fixture = createFixtureProject("passing-web");
    webBinds(fixture, '        MYSTERY: Cloudflare.D1.Mystery("Odd", { name: "demo-app-odd" }),');
    expect(errorsOf(fixture, "BL-701").join("\n")).toMatch(/MYSTERY is D1\.Mystery "Odd"/);
  });

  test("a bound value that is not a stand-in, a text value or a hand-written binding is a BL-701 error", () => {
    fixture = createFixtureProject("passing-web");
    webBinds(fixture, "        ODD: { nothing: true },");
    expect(errorsOf(fixture, "BL-701").join("\n")).toMatch(
      /ODD is a value the checker cannot classify/,
    );
  });

  test("a refused evaluation does not also print the errors that only follow from it", () => {
    fixture = createFixtureProject("passing-web");
    webBinds(fixture, "        ODD: { nothing: true },");
    const ids = findingsOf(fixture).map((f) => f.ruleId);
    expect(ids).toContain("BL-701");
    expect(ids).not.toContain("BL-502");
    expect(ids).not.toContain("BL-503");
  });
});
