// Review probes, round 5: infra/app.ts is the app's only when kit-app.json lists it, and the
// rest of infra/ and the stack (alchemy.run.ts) stay the kit's.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { check, inKit, makeApp } from "./upgrade-fixture.mjs";

describe.skipIf(!inKit)("round 5 probes: infra/app.ts ownership", () => {
  const apps = [];
  const fresh = (options) => {
    const app = makeApp(options);
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });
  const report = async (app) => {
    const result = await check(app, ["--json"]);
    const json = JSON.parse(result.out);
    return { exitCode: result.exitCode, pairs: json.findings.map((i) => [i.path, i.code]) };
  };
  const secretFile = `export default function appInfra(context) {
  return context.secret("APP_API_KEY");
}
`;

  test("an app's own infra/app.ts, with the documented secret, passes", async () => {
    const app = fresh();
    app.write("infra/app.ts", secretFile);
    const result = await report(app);
    expect(result.pairs).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a sibling in infra/ is not the app's", async () => {
    const app = fresh();
    app.write("infra/app.ts", secretFile);
    app.write("infra/extra.ts", "export {};\n");
    const result = await report(app);
    expect(result.exitCode).toBe(1);
    expect(result.pairs).toEqual([["infra/extra.ts", "added-outside-paths"]]);
  });

  test("a case variant of the file is not the app's", async () => {
    const app = fresh();
    app.write("infra/App.ts", secretFile);
    const result = await report(app);
    expect(result.exitCode).toBe(1);
    expect(result.pairs.map(([path]) => path)).toContain("infra/App.ts");
  });

  test("an app whose kit-app.json leaves infra/app.ts out keeps it the kit's", async () => {
    const app = fresh();
    const kitApp = JSON.parse(app.read("kit-app.json"));
    app.write(
      "kit-app.json",
      `${JSON.stringify({ ...kitApp, paths: kitApp.paths.filter((p) => p !== "infra/app.ts") }, null, 2)}\n`,
    );
    app.write("infra/app.ts", secretFile);
    const result = await report(app);
    expect(result.exitCode).toBe(1);
    expect(result.pairs.map(([path]) => path)).toContain("infra/app.ts");
  });
});
