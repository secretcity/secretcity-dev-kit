// Review probes for pull request 17 (Release 2.0.0), round 1, at head 7fd1ade. They attack the
// release-only commits: the kit-only acceptance in kit:upstream-check and kit:init (7fd1ade), the test
// skips added at release level, and the AGENTS.md trim and CHANGELOG migration steps. Blocks A to C
// pass at the head (the guard holds); blocks D and E fail at the head (the findings in the report).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { valuesDifference } from "./check-upstream.mjs";
import { parseIdentity, rewriteFiles } from "./init-app.mjs";
import { KIT_ONLY_SCRIPTS, KIT_ONLY_WORKSPACE_LINE } from "./kit-only.mjs";
import { check, inKit, kitRoot, makeApp } from "./upgrade-fixture.mjs";

const read = (path) => readFileSync(join(kitRoot, path), "utf8");

describe.skipIf(!inKit)(
  "(A) the kit-only acceptance accepts exactly the absence, nothing more",
  () => {
    const apps = [];
    const fresh = () => {
      const app = makeApp();
      apps.push(app);
      return app;
    };
    afterEach(() => {
      for (const app of apps.splice(0)) app.dispose();
    });
    async function pairs(app) {
      const result = await check(app, ["--json"]);
      const json = JSON.parse(result.out);
      return { exitCode: result.exitCode, pairs: json.findings.map((f) => [f.path, f.code]) };
    }
    const withoutEvalScripts = (app, extra = (pkg) => pkg) => {
      const pkg = JSON.parse(app.read("package.json"));
      for (const script of KIT_ONLY_SCRIPTS) delete pkg.scripts[script];
      app.write("package.json", `${JSON.stringify(extra(pkg), null, 2)}\n`);
    };

    test("the workspace entry rewritten as ./evals is a change, not an absence", async () => {
      const app = fresh();
      app.write(
        "pnpm-workspace.yaml",
        app.read("pnpm-workspace.yaml").replace("  - evals\n", "  - ./evals\n"),
      );
      expect((await pairs(app)).pairs).toEqual([["pnpm-workspace.yaml", "values-outside-keys"]]);
    });

    test("the evals entry removed and a sub-folder of it added is refused", async () => {
      const app = fresh();
      app.write(
        "pnpm-workspace.yaml",
        app.read("pnpm-workspace.yaml").replace(KIT_ONLY_WORKSPACE_LINE, "  - evals/sub\n"),
      );
      expect((await pairs(app)).pairs).toEqual([["pnpm-workspace.yaml", "values-outside-keys"]]);
    });

    test("the eval scripts removed and a lookalike (Cyrillic e) script added is refused", async () => {
      const app = fresh();
      withoutEvalScripts(app, (pkg) => ({
        ...pkg,
        scripts: { ...pkg.scripts, еvals: "node x.mjs" },
      }));
      expect((await pairs(app)).pairs).toEqual([["package.json", "values-outside-keys"]]);
    });

    test("the two eval scripts kept but their values swapped is refused", async () => {
      const app = fresh();
      const pkg = JSON.parse(app.read("package.json"));
      const [a, b] = KIT_ONLY_SCRIPTS;
      [pkg.scripts[a], pkg.scripts[b]] = [pkg.scripts[b], pkg.scripts[a]];
      app.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
      expect((await pairs(app)).pairs).toEqual([["package.json", "values-outside-keys"]]);
    });

    test("the eval scripts removed together with the app's own name and version passes", async () => {
      const app = fresh();
      withoutEvalScripts(app, (pkg) => ({ ...pkg, name: "chores", version: "0.0.0" }));
      const result = await pairs(app);
      expect(result.pairs).toEqual([]);
      expect(result.exitCode).toBe(0);
    });
  },
);

describe("(B) kit:init's output is exactly what the upgrade check accepts", () => {
  test.skipIf(!inKit)(
    "the kit's package.json and pnpm-workspace.yaml through rewriteFiles pass valuesDifference",
    () => {
      const files = {
        "service.yaml": read("service.yaml"),
        "package.json": read("package.json"),
        "pnpm-workspace.yaml": read("pnpm-workspace.yaml"),
        "apps/web/index.html": read("apps/web/index.html"),
      };
      const identity = parseIdentity([
        "--id",
        "chores",
        "--repository",
        "you/chores",
        "--name",
        "Chores",
        "--tile",
        "c",
      ]);
      const out = Object.fromEntries(rewriteFiles(identity, files));
      for (const script of KIT_ONLY_SCRIPTS)
        expect(JSON.parse(out["package.json"]).scripts).not.toHaveProperty([script]);
      expect(out["pnpm-workspace.yaml"]).not.toMatch(KIT_ONLY_WORKSPACE_LINE);
      expect(
        valuesDifference("package.json", files["package.json"], out["package.json"], [
          "name",
          "version",
        ]),
      ).toBeUndefined();
      expect(
        valuesDifference(
          "pnpm-workspace.yaml",
          files["pnpm-workspace.yaml"],
          out["pnpm-workspace.yaml"],
          ["catalog.+"],
        ),
      ).toBeUndefined();
    },
  );
});

describe("(C) the release's test skips never fire in the kit", () => {
  test.skipIf(!inKit)(
    "the kit carries apps/reference, copier.yml and both code hosts' CI files",
    () => {
      for (const path of [
        "apps/reference",
        "copier.yml",
        ".github/workflows/pr-preview.yml",
        ".gitlab-ci.yml",
        "llms.txt",
      ]) {
        expect(
          existsSync(join(kitRoot, path)),
          `${path} must exist in the kit, or a release skip hides its tests`,
        ).toBe(true);
      }
    },
  );
});

describe("(D) the AGENTS.md trim loses no rule", () => {
  test.skipIf(!inKit)(
    "AGENTS.md still tells the agent to say which checks ran and what it could not test",
    () => {
      const agents = read("AGENTS.md");
      expect(agents).toMatch(/which checks ran/);
      expect(agents).toMatch(/could not test/);
    },
  );
});

describe("(E) the CHANGELOG migration steps agree with docs/migrating-to-2.md", () => {
  test.skipIf(!inKit)(
    "Workers Builds is disconnected before the update's pull request is merged, not after the first apply",
    () => {
      const changelog = read("CHANGELOG.md");
      const section = changelog.slice(
        changelog.indexOf("### Migrating an app on 1.2.0"),
        changelog.indexOf("## 1.2.0"),
      );
      expect(read("docs/migrating-to-2.md")).toMatch(
        /Before the update's pull request is merged, disconnect Workers Builds/,
      );
      expect(section).not.toMatch(
        /Disconnect Workers Builds from the Worker once the first apply has succeeded/,
      );
    },
  );
});
