// BL-704, BL-706 and BL-709 on the evaluated stack: which Worker is judged, which Preview stages
// are evaluated and which Access resources production may declare. Each edit is something
// infra/app.ts could add; each test says what the rules must report.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "./run-baseline-check.ts";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";

let fixture: FixtureProject | undefined;

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

function withProgram(statements: string): FixtureProject {
  fixture = createFixtureProject("passing-web");
  fixture.replaceInFile(
    "alchemy.run.ts",
    '    let accessAudience = "";\n',
    `    let accessAudience = "";\n${statements}\n`,
  );
  return fixture;
}

const errorsOf = (project: FixtureProject, rule: string) =>
  runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
  })
    .findings.filter((f) => f.severity === "error" && f.ruleId === rule)
    .map((f) => f.message);

describe("a second Worker is judged like the first", () => {
  test("BL-709: a second Worker named alchemy-state-store is an error", () => {
    const project = withProgram(
      '    yield* Cloudflare.Worker("Store", { name: "alchemy-state-store", main: "worker/index.ts", env: {} });',
    );
    expect(errorsOf(project, "BL-709")).not.toEqual([]);
  });

  test("BL-704: a second Worker with a fixed name in a Preview is an error", () => {
    const project = withProgram(
      '    yield* Cloudflare.Worker("Jobs", { name: "demo-app-jobs", main: "worker/index.ts", env: {} });',
    );
    expect(errorsOf(project, "BL-704")).not.toEqual([]);
  });
});

describe("BL-704 judges names that vary with the stage, not one evaluated stage", () => {
  test("a fixed name that happens to contain pr-1 is an error", () => {
    const project = withProgram(
      '    yield* Cloudflare.R2.Bucket("Cache", { name: "demo-app-cache-pr-1" });',
    );
    expect(errorsOf(project, "BL-704")).not.toEqual([]);
  });
});

describe("BL-706: production declares no Access resource besides the kit's application", () => {
  test("an Access identity provider declared in production is an error", () => {
    const project = withProgram(
      '    if (!preview) yield* Cloudflare.Access.IdentityProvider("Idp", { name: "extra-idp" });',
    );
    expect(errorsOf(project, "BL-706")).not.toEqual([]);
  });
});

describe("every Worker the stack declares is judged, not only the first recorded", () => {
  const twoExtraWorkers = (second: string) =>
    [
      '    yield* Cloudflare.Worker("Jobs", { name: preview ? `demo-app-jobs-${stack.stage}` : "demo-app-jobs", main: "worker/index.ts", env: {} });',
      `    yield* Cloudflare.Worker("Second", { name: ${second}, main: "worker/index.ts", env: {} });`,
    ].join("\n");

  test("BL-709: a later Worker named alchemy-state-store is an error", () => {
    const project = withProgram(twoExtraWorkers('"alchemy-state-store"'));
    expect(errorsOf(project, "BL-709")).not.toEqual([]);
  });

  test("BL-704: a later Worker with a fixed name in a Preview is an error", () => {
    const project = withProgram(twoExtraWorkers('"demo-app-shared"'));
    expect(errorsOf(project, "BL-704")).not.toEqual([]);
  });

  test("the rules judge the kit's Worker (id Web), not whichever Worker was recorded first", () => {
    const project = withProgram(
      twoExtraWorkers('preview ? `demo-app-b-${stack.stage}` : "demo-app-b"'),
    );
    // The fixture's Web Worker binds ACCESS_AUD from the Access application; the extra Workers bind
    // nothing. Judged on Web, BL-706 passes; judged on the first extra Worker, it fails.
    expect(errorsOf(project, "BL-706")).toEqual([]);
  });
});
