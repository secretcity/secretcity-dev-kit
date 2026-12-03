// Tests of the 1.x to 2.0 migration scripts, on fixture apps: a tiny kit with a "v1.2.0" release and a
// later commit, and apps made from it. No network, no Copier, no Cloudflare.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, test } from "vite-plus/test";
import { defaultKitApp, kitAppText } from "../kit-app.mjs";
import { classifyConfig, parseConfig, renderInfraApp } from "./config-conversion.mjs";
import { DEMO_FILES } from "./demo-files.mjs";
import { after, before, relativeSpecifiers, rewriteSpecifiers, STASH_PATH } from "./migrate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const kitRoot = join(here, "../../..");
const config = readFileSync(join(here, "fixtures/cloudflare.config.ts.txt"), "utf8");
const folders = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.email=a@example.test",
      "-c",
      "user.name=a",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
const put = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (root, path) => readFileSync(join(root, path), "utf8");
const tmp = (name) => {
  const folder = mkdtempSync(join(tmpdir(), `kit-migrate-${name}-`));
  folders.push(folder);
  return folder;
};

const RELEASE = {
  "service.yaml": 'id: kit-demo\nbrand:\n  name: "Kit demo"\n',
  "apps/web/cloudflare.config.ts": config,
  "apps/web/worker/entry.ts": "export default { fetch: () => new Response('kit') };\n",
  "apps/web/worker/types.ts": "export type Env = {};\n",
  "apps/web/worker/entry.test.ts": 'const url = "https://kit-demo.example/";\n',
  "apps/web/src/lib/navigation.ts": "export const primaryNavigation = [];\n",
  "apps/web/src/style.css": "body {}\n",
  "apps/web/src/routeTree.gen.ts": "// generated\n",
  "apps/web/src/routes/index.tsx":
    'import { LandingPage } from "../pages/landing-page.tsx";\nexport const Route = LandingPage;\n',
  "apps/web/src/pages/landing-page.tsx": "export const LandingPage = 1;\n",
  "apps/web/src/pages/pattern-parts.tsx":
    'import { HOURS } from "../lib/pattern-samples.ts";\nimport { page } from "../lib/page-meta.ts";\nimport * as echarts from "echarts";\nexport const PatternCard = [HOURS, page, echarts];\n',
  "apps/web/src/lib/pattern-samples.ts": "export const HOURS = [];\n",
  "apps/web/src/lib/page-meta.ts": "export const page = 1;\n",
  "apps/web/package.json": '{"dependencies":{"react":"1","echarts":"5"}}\n',
  "alchemy.run.ts": "export const stack = 'kit-demo';\n",
};

/** A tiny kit: tag v1.2.0 holds the 1.x files, a later commit the 2.0 pieces the migration reads. */
function makeKit() {
  const kit = mkdtempSync(join(tmpdir(), "kit-migrate-kit-"));
  git(kit, "init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(RELEASE)) put(kit, path, text);
  git(kit, "add", "-A");
  git(kit, "commit", "-q", "-m", "1.2.0");
  git(kit, "tag", "-m", "1.2.0", "v1.2.0");
  rmSync(join(kit, "apps/web/package.json"));
  put(kit, "apps/web/package.json", '{"dependencies":{"react":"1"}}\n');
  mkdirSync(join(kit, "packages/baseline-check/src"), { recursive: true });
  cpSync(
    join(kitRoot, "packages/baseline-check/src/upgradability.ts"),
    join(kit, "packages/baseline-check/src/upgradability.ts"),
  );
  put(
    kit,
    "tooling/kit/kit-files.json",
    `${JSON.stringify({ kit: { repository: "https://github.com/example/kit.git", version: "2.0.0" } })}\n`,
  );
  git(kit, "add", "-A");
  git(kit, "commit", "-q", "-m", "2.0");
  return kit;
}

/** An app made from the release: the release's files with the id replaced, committed, with answers. */
function makeApp(edit = () => {}) {
  const app = tmp("app");
  git(app, "init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(RELEASE))
    put(app, path, text.replaceAll("kit-demo", "chores"));
  put(
    app,
    ".copier-answers.yml",
    "_commit: v1.2.0\n_src_path: https://github.com/example/kit.git\n",
  );
  put(app, ".env", "SECRET_IGNORED=1\n");
  put(app, ".dev.vars", "ALSO_IGNORED=1\n");
  edit(app);
  git(app, "add", "-A");
  git(app, "commit", "-q", "-m", "app");
  return app;
}

const quiet = () => {
  const out = [];
  return { out, log: (m) => out.push(m), error: (m) => out.push(m) };
};
const tree = (app) => git(app, "status", "--porcelain=v1", "-uall");
const kit = makeKit();
const kits = [kit];
afterAll(() => {
  for (const folder of kits) rmSync(folder, { recursive: true, force: true });
});

const withBinding = (line) => (app) =>
  put(
    app,
    "apps/web/cloudflare.config.ts",
    read(app, "apps/web/cloudflare.config.ts").replace(
      "      DB: bindings.d1(",
      `${line}\n      DB: bindings.d1(`,
    ),
  );

describe("converting the bindings an app added to cloudflare.config.ts", () => {
  const convert = (lines, base = config) => {
    const added = base.replace("      DB: bindings.d1(", `${lines}\n      DB: bindings.d1(`);
    return classifyConfig({ current: parseConfig(added), release: parseConfig(base) });
  };

  test("the release's own config has no binding of the app's", () => {
    expect(classifyConfig({ current: parseConfig(config), release: parseConfig(config) })).toEqual({
      converted: [],
      problems: [],
    });
  });

  test("a secret, a literal, a bucket in both modes, a queue and a stage-dependent text convert", () => {
    const { converted, problems } = convert(`
      API_KEY: bindings.secret(),
      REGION: bindings.text("eu"),
      MODE: ctx.isPreview ? "trial" : "live",
      UPLOADS: bindings.r2(ctx.isPreview ? { name: "u-preview" } : { name: "u-production" }),
      FILES: ctx.isPreview ? bindings.r2({ name: "f-preview" }) : bindings.r2({ name: "f-prod" }),
      JOBS: bindings.queue({ name: "jobs" }),`);
    expect(problems).toEqual([]);
    expect(renderInfraApp(converted)).toBe(`import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import type { AppInfraContext } from "./context.ts";

// Written by the kit's 2.0 migration from apps/web/cloudflare.config.ts.
// Each binding below stood in cloudflare.config.ts. Check the next \`vp run infra:plan\` before anyone
// applies it: a resource that already exists must be adopted, not created a second time.
// Add your own resources in this file (docs/upgrades.md).
export default function appInfra(context: AppInfraContext) {
  return Effect.gen(function* () {
    const apiKey = yield* context.secret("API_KEY");
    const uploads = yield* Cloudflare.R2.Bucket("Uploads", {
      name: context.isProduction ? "u-production" : context.name("uploads"),
    });
    const files = yield* Cloudflare.R2.Bucket("Files", {
      name: context.isProduction ? "f-prod" : context.name("files"),
    });
    const jobs = yield* Cloudflare.Queues.Queue("Jobs", {
      name: context.isProduction ? "jobs" : context.name("jobs"),
    });
    return {
      env: {
        API_KEY: apiKey,
        REGION: "eu",
        MODE: context.isProduction ? "live" : "trial",
        UPLOADS: uploads,
        FILES: files,
        JOBS: jobs,
      },
    };
  });
}
`);
  });

  test("a secret alone needs no Cloudflare import", () => {
    const { converted } = convert("API_KEY: bindings.secret(),");
    expect(renderInfraApp(converted)).not.toContain("@alchemy.run/cloudflare");
  });

  test.each([
    ["a KV namespace", 'CACHE: bindings.kv({ id: "abc" }),', "CACHE", "title"],
    ["a second D1", 'OTHER: bindings.d1({ name: "x", id: "y" }),', "OTHER", "migrations"],
    [
      "a bucket with a jurisdiction",
      'B: bindings.r2({ name: "b", jurisdiction: "eu" }),',
      "B",
      "jurisdiction",
    ],
    ["a binding of another kind", "AI: bindings.ai(),", "AI", "no conversion"],
    ["a value that is not a call", "X: someFunction(),", "X", "not a `bindings"],
    ["text that is not a literal", "T: bindings.text(computed),", "T", "text"],
    ["a name the kit binds", "APP_ENV: bindings.secret(),", "APP_ENV", "binds this name"],
  ])("%s is refused, naming the file and the binding", (_name, line, binding, fragment) => {
    const base = line.startsWith("APP_ENV") ? config.replace(/\n\s*APP_ENV:.*\n/, "\n") : config;
    const { converted, problems } = convert(line, base);
    expect(converted).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("apps/web/cloudflare.config.ts");
    expect(problems[0]).toContain(binding);
    expect(problems[0]).toContain(fragment);
  });

  test("a changed kit binding is refused", () => {
    const edited = config.replace('bindings.text("")', 'bindings.text("changed")');
    const { problems } = classifyConfig({
      current: parseConfig(edited),
      release: parseConfig(config),
    });
    expect(problems.join("\n")).toContain("you changed it");
  });

  test("a change outside env is refused, with nothing converted", () => {
    const edited = config.replace("workersDev: true", "workersDev: false");
    const { problems } = classifyConfig({
      current: parseConfig(edited),
      release: parseConfig(config),
    });
    expect(problems.join("\n")).toContain("outside `env`");
  });

  test("a config with two env objects is refused", () => {
    expect(parseConfig(`${config}\nconst x = { env: { A: 1 } };\n`).error).toContain("2");
  });
});

describe("the import rewrite", () => {
  test("relative specifiers are found, packages are not", () => {
    expect(
      relativeSpecifiers(
        'import a from "./a.ts";\nimport b from "react";\nexport * from "../c.ts";\nawait import("./d.ts");\n',
      ),
    ).toEqual(["./a.ts", "../c.ts", "./d.ts"]);
  });
  test("a moved file keeps pointing at what did not move", () => {
    const text =
      'import { a } from "./pattern-parts.tsx";\nimport { b } from "../lib/page-meta.ts";\n';
    const result = rewriteSpecifiers({
      text,
      oldFile: "apps/web/src/pages/x.tsx",
      newFile: "apps/web/src/app/demo/pages/x.tsx",
      target: (path) =>
        path === "apps/web/src/pages/pattern-parts.tsx"
          ? "apps/web/src/app/demo/pages/pattern-parts.tsx"
          : undefined,
    });
    expect(result).toBe(
      'import { a } from "./pattern-parts.tsx";\nimport { b } from "../../../lib/page-meta.ts";\n',
    );
  });
});

describe("before the update", () => {
  const appPage = (app) => {
    put(
      app,
      "apps/web/src/pages/chores-page.tsx",
      'import { PatternCard } from "./pattern-parts.tsx";\nexport const ChoresPage = PatternCard;\n',
    );
    put(
      app,
      "apps/web/src/routes/chores.tsx",
      'import { ChoresPage } from "../pages/chores-page.tsx";\nexport const Route = ChoresPage;\n',
    );
  };

  test("an app that is not 1.x is left alone", () => {
    const app = makeApp((dir) => rmSync(join(dir, "apps/web/cloudflare.config.ts")));
    const { out, ...io } = quiet();
    expect(before({ app, kit, ...io })).toBe(0);
    expect(tree(app)).toBe("");
    expect(out.join("\n")).toContain("not a 1.x copy");
  });

  test("an untouched 1.x copy gets kit-app.json, AGENTS.app.md and notes, and kit-app.json is the file kit:init writes", () => {
    const app = makeApp();
    expect(before({ app, kit, ...quiet() })).toBe(0);
    const expected = kitAppText(
      defaultKitApp({ repository: "https://github.com/example/kit.git", tag: "v1.2.0" }),
    );
    expect(read(app, "kit-app.json")).toBe(expected);
    expect(read(app, "AGENTS.app.md")).toContain("rules for agents");
    expect(existsSync(join(app, "docs/app/migration-2-0.md"))).toBe(true);
  });

  test("an app page that imports a demo component gets a copy it owns, with its imports followed", () => {
    const app = makeApp(appPage);
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(read(app, "apps/web/src/pages/chores-page.tsx")).toContain(
      '"../app/demo/pages/pattern-parts.tsx"',
    );
    const copy = read(app, "apps/web/src/app/demo/pages/pattern-parts.tsx");
    expect(copy).toContain('"../lib/pattern-samples.ts"');
    expect(copy).toContain('"../../../lib/page-meta.ts"');
    expect(existsSync(join(app, "apps/web/src/app/demo/lib/pattern-samples.ts"))).toBe(true);
    // the kit's own pristine files are not rewritten, and the originals are not deleted
    expect(read(app, "apps/web/src/routes/index.tsx")).toContain("../pages/landing-page.tsx");
    expect(existsSync(join(app, "apps/web/src/pages/pattern-parts.tsx"))).toBe(true);
    expect(existsSync(join(app, "apps/web/src/app/demo/pages/landing-page.tsx"))).toBe(false);
    expect(read(app, "docs/app/migration-2-0.md")).toContain("echarts");
    // the page itself sits in a folder 2.0 gives to the kit, and the notes say so
    expect(read(app, "docs/app/migration-2-0.md")).toContain("apps/web/src/pages/chores-page.tsx");
  });

  test("the converted bindings wait in the stash, not in infra/app.ts, until the update has run", () => {
    const app = makeApp(withBinding("      API_KEY: bindings.secret(),"));
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(read(app, STASH_PATH)).toContain('context.secret("API_KEY")');
    expect(existsSync(join(app, "infra/app.ts"))).toBe(false);
  });

  test("running it twice changes nothing the second time", () => {
    const app = makeApp((dir) => {
      appPage(dir);
      withBinding('      UPLOADS: bindings.r2({ name: "u" }),')(dir);
    });
    expect(before({ app, kit, ...quiet() })).toBe(0);
    const first = tree(app);
    const files = [
      "kit-app.json",
      STASH_PATH,
      "apps/web/src/pages/chores-page.tsx",
      "docs/app/migration-2-0.md",
    ].map((f) => read(app, f));
    const { out, ...io } = quiet();
    expect(before({ app, kit, ...io })).toBe(0);
    expect(tree(app)).toBe(first);
    expect(
      [
        "kit-app.json",
        STASH_PATH,
        "apps/web/src/pages/chores-page.tsx",
        "docs/app/migration-2-0.md",
      ].map((f) => read(app, f)),
    ).toEqual(files);
    expect(out.join("\n")).toContain("nothing to do");
  });

  test("it never touches .env or .dev.vars, and stages only what it wrote", () => {
    const app = makeApp(appPage);
    before({ app, kit, ...quiet() });
    expect(read(app, ".env")).toBe("SECRET_IGNORED=1\n");
    expect(read(app, ".dev.vars")).toBe("ALSO_IGNORED=1\n");
    expect(tree(app)).not.toMatch(/\.env|\.dev\.vars/);
    expect(git(app, "diff", "--name-only")).toBe("");
  });

  test.each([
    [
      "a Worker route in entry.ts",
      "apps/web/worker/entry.ts",
      "export default { fetch: () => new Response('mine') };\n",
      "worker/app/routes.ts",
    ],
    [
      "a declaration in types.ts",
      "apps/web/worker/types.ts",
      "export type Env = { X: 1 };\n",
      "infra/app.ts",
    ],
    [
      "a navigation entry",
      "apps/web/src/lib/navigation.ts",
      "export const primaryNavigation = [1];\n",
      "appNavigation",
    ],
    ["a style", "apps/web/src/style.css", "body { color: red }\n", "app.css"],
    [
      "a resource in alchemy.run.ts",
      "alchemy.run.ts",
      "export const stack = 'chores'; // bucket\n",
      "infra/app.ts",
    ],
  ])(
    "%s stops the update, changing nothing, and says where the change goes",
    (_name, path, text, where) => {
      const app = makeApp((dir) => put(dir, path, text));
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(tree(app)).toBe("");
      const message = out.join("\n");
      expect(message).toContain(where);
      expect(message).toContain("(1) Before the update");
      expect(message).toContain("Your change from the release");
    },
  );

  test("a binding it cannot convert stops the update and names the file and the binding", () => {
    const app = makeApp(withBinding('      CACHE: bindings.kv({ id: "abc123" }),'));
    const { out, ...io } = quiet();
    expect(before({ app, kit, ...io })).toBe(1);
    expect(tree(app)).toBe("");
    expect(out.join("\n")).toMatch(
      /apps\/web\/cloudflare\.config\.ts, binding CACHE.*Cloudflare\.KV\.Namespace/s,
    );
  });

  test("a different file already at the place of a copy stops the update", () => {
    const app = makeApp((dir) => {
      appPage(dir);
      put(dir, "apps/web/src/app/demo/pages/pattern-parts.tsx", "export const mine = 1;\n");
    });
    const { out, ...io } = quiet();
    expect(before({ app, kit, ...io })).toBe(1);
    expect(out.join("\n")).toContain("apps/web/src/app/demo/pages/pattern-parts.tsx");
  });

  test("an infra/app.ts the migration did not write is not replaced", () => {
    const app = makeApp((dir) => {
      put(dir, "infra/app.ts", "export default () => 1;\n");
      withBinding("      API_KEY: bindings.secret(),")(dir);
    });
    const { out, ...io } = quiet();
    expect(before({ app, kit, ...io })).toBe(1);
    expect(out.join("\n")).toContain("infra/app.ts: it exists");
  });

  test("a release that is not in the kit's clone stops the update", () => {
    const app = makeApp((dir) => put(dir, ".copier-answers.yml", "_commit: v0.0.1\n"));
    const { out, ...io } = quiet();
    expect(before({ app, kit, ...io })).toBe(1);
    expect(out.join("\n")).toContain("not in the kit's clone");
  });

  test("a kit-app.json that exists is left as it is", () => {
    const app = makeApp((dir) => put(dir, "kit-app.json", '{"mine":true}\n'));
    before({ app, kit, ...quiet() });
    expect(read(app, "kit-app.json")).toBe('{"mine":true}\n');
  });

  test("files that differ from the release only by the id and layout are put back as shipped", () => {
    const app = makeApp((dir) =>
      put(dir, "apps/web/worker/entry.test.ts", 'const url = "https://chores.example/" ;\n'),
    );
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(read(app, "apps/web/worker/entry.test.ts")).toBe(
      RELEASE["apps/web/worker/entry.test.ts"],
    );
  });
});

describe("after the update", () => {
  const updated = (extra = {}) => {
    const app = makeApp(withBinding("      API_KEY: bindings.secret(),"));
    before({ app, kit, ...quiet() });
    // Copier's update puts the kit's empty infra/app.ts in place
    put(
      app,
      "infra/app.ts",
      "export default function appInfra() {\n  return Effect.succeed({ env: {} });\n}\n",
    );
    put(
      app,
      ".copier-answers.yml",
      "_commit: v2.0.0\n_src_path: https://github.com/example/kit.git\n",
    );
    for (const [path, text] of Object.entries(extra)) put(app, path, text);
    return app;
  };

  test("the converted infra/app.ts replaces the kit's empty one and kit.tag follows the release", () => {
    const app = updated();
    const { out, ...io } = quiet();
    expect(after({ app, ...io })).toBe(0);
    expect(read(app, "infra/app.ts")).toBe(read(app, STASH_PATH));
    expect(JSON.parse(read(app, "kit-app.json")).kit.tag).toBe("v2.0.0");
    expect(out.join("\n")).toContain("vp run ready");
  });

  test("an infra/app.ts the person already changed is not replaced", () => {
    const app = updated({ "infra/app.ts": "export default function appInfra() { return 1; }\n" });
    const { out, ...io } = quiet();
    expect(after({ app, ...io })).toBe(1);
    expect(read(app, "infra/app.ts")).toBe("export default function appInfra() { return 1; }\n");
    expect(out.join("\n")).toContain(STASH_PATH);
  });

  test("running it twice changes nothing", () => {
    const app = updated();
    after({ app, ...quiet() });
    const first = [read(app, "infra/app.ts"), read(app, "kit-app.json")];
    after({ app, ...quiet() });
    expect([read(app, "infra/app.ts"), read(app, "kit-app.json")]).toEqual(first);
  });

  test("conflict markers the update left are listed", () => {
    const app = updated({
      "apps/web/src/x.ts": "<<<<<<< before updating\na\n=======\nb\n>>>>>>> after updating\n",
    });
    git(app, "add", "-A");
    const { out, ...io } = quiet();
    after({ app, ...io });
    expect(out.join("\n")).toContain("apps/web/src/x.ts");
  });
});

describe("the kit's side of the migration", () => {
  const copier = readFileSync(join(kitRoot, "copier.yml"), "utf8");
  const inKit = existsSync(join(kitRoot, "copier.yml"));

  test.skipIf(!inKit)(
    "copier.yml runs both stages from the kit's clone and leaves the scripts out of an app",
    () => {
      expect(copier).toContain("tooling/kit/migrate/migrate.mjs");
      expect(copier).toMatch(/_stage == 'before'[\s\S]*migrate\.mjs[\s\S]*- before/);
      expect(copier).toMatch(/_stage == 'after'[\s\S]*migrate\.mjs[\s\S]*- after/);
      expect(copier).toContain("- tooling/kit/migrate/**");
    },
  );

  test.skipIf(!inKit)(
    "the demo files are gone from apps/web, where the app would import them",
    () => {
      for (const file of DEMO_FILES)
        expect(existsSync(join(kitRoot, "apps/web/src", file))).toBe(false);
    },
  );

  test.skipIf(!inKit)(
    "every demo file is in the 1.2.0 release, when this clone has its tag",
    () => {
      let listed;
      try {
        listed = execFileSync("git", ["ls-tree", "-r", "--name-only", "v1.2.0", "apps/web/src"], {
          cwd: kitRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).split("\n");
      } catch {
        return; // a clone without the tag: the release is not here to compare
      }
      for (const file of DEMO_FILES) expect(listed).toContain(`apps/web/src/${file}`);
    },
  );
});
