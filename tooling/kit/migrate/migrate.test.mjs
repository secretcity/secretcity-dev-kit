// Tests of the 1.x to 2.0 migration scripts, on fixture apps: a tiny kit with a "v1.2.0" release and a
// later commit, and apps made from it. No network, no Copier, no Cloudflare.
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, test, vi } from "vite-plus/test";

// The kit tests run beside other work; each case starts several git processes.
vi.setConfig({ testTimeout: 60_000 });
import { defaultKitApp, kitAppText } from "../kit-app.mjs";
import {
  classifyConfig,
  findDeclarations,
  parseConfig,
  renderInfraApp,
  withoutDeclarations,
} from "./config-conversion.mjs";
import { DEMO_FILES } from "./demo-files.mjs";
import {
  after,
  before,
  fishQuote,
  PENDING_PATH,
  relativeSpecifiers,
  rewriteSpecifiers,
  STASH_PATH,
  tagFor,
} from "./migrate.mjs";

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

test("the standalone migration checks linked input and stays inert on import", () => {
  const cwd = tmp("linked");
  const link = join(cwd, "linked migration.mjs");
  symlinkSync(join(here, "migrate.mjs"), link);
  const run = (...args) =>
    spawnSync(process.execPath, args, {
      cwd,
      encoding: "utf8",
      env: { HOME: cwd, PATH: process.env.PATH },
      timeout: 10000,
    });
  const invalid = run(link, "--invalid");
  expect(invalid.status).toBe(2);
  expect(invalid.stderr).toContain("usage: migrate.mjs");
  const imported = run("--input-type=module", "--eval", "await import(process.argv[1])", link);
  expect(imported.status).toBe(0);
  expect(imported.stdout + imported.stderr).toBe("");
});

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
  // 2.0 removes the demo pages and their data.
  for (const gone of [
    "apps/web/src/pages/landing-page.tsx",
    "apps/web/src/pages/pattern-parts.tsx",
    "apps/web/src/lib/pattern-samples.ts",
  ])
    rmSync(join(kit, gone));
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
    expect(renderInfraApp(converted)).toBe(`import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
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
    }).pipe(Alchemy.RemovalPolicy.retain(context.isProduction));
    const files = yield* Cloudflare.R2.Bucket("Files", {
      name: context.isProduction ? "f-prod" : context.name("files"),
    }).pipe(Alchemy.RemovalPolicy.retain(context.isProduction));
    const jobs = yield* Cloudflare.Queues.Queue("Jobs", {
      name: context.isProduction ? "jobs" : context.name("jobs"),
    }).pipe(Alchemy.RemovalPolicy.retain(context.isProduction));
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
    [
      "a Cloudflare credential",
      "CLOUDFLARE_API_TOKEN: bindings.secret(),",
      "CLOUDFLARE_API_TOKEN",
      "deploy credential",
    ],
    [
      "an Alchemy password",
      "ALCHEMY_PASSWORD: bindings.secret(),",
      "ALCHEMY_PASSWORD",
      "ALCHEMY_*",
    ],
    [
      "a baseline-check variable",
      "BASELINE_CHECK_X: bindings.secret(),",
      "BASELINE_CHECK_X",
      "BASELINE_CHECK_*",
    ],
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

  test("the notes tell the person to adopt the 1.x Worker, with the app's service id", () => {
    const app = makeApp();
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(read(app, "docs/app/migration-2-0.md")).toContain("adoptWorker: chores");
    expect(read(app, "service.yaml")).not.toContain("adoptWorker");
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
      put(
        dir,
        "alchemy.run.ts",
        `${read(dir, "alchemy.run.ts")}const u = yield* Cloudflare.R2.Bucket("Uploads", { name: "u" });\nvoid u;\n`,
      );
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

  describe("what 1.x documented and 2.0 moves", () => {
    const releaseAlchemy = RELEASE["alchemy.run.ts"];
    const declarations = `const uploadsProduction = yield* Cloudflare.R2.Bucket("UploadsProduction", {
  name: "u-production",
});
const uploadsPreview = yield* Cloudflare.R2.Bucket("UploadsPreview", {
  name: "u-preview",
});
void [uploadsProduction, uploadsPreview];
`;
    const r2 =
      'UPLOADS: bindings.r2(ctx.isPreview ? { name: "u-preview" } : { name: "u-production" }),';

    test("a Worker route in entry.ts is kept, the release's entry.ts put back, and a stub written", () => {
      const app = makeApp((dir) =>
        put(
          dir,
          "apps/web/worker/entry.ts",
          "export default { fetch: () => new Response('mine') };\n",
        ),
      );
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(0);
      expect(read(app, "apps/web/worker/entry.ts")).toBe(RELEASE["apps/web/worker/entry.ts"]);
      expect(read(app, "docs/app/migration-2-0/worker-entry.ts.1x.txt")).toContain("mine");
      const stub = read(app, "apps/web/worker/app/migrated-routes.ts");
      expect(stub).toContain("export const migratedRoutes");
      expect(stub).toContain("AppRouteHandler");
      expect(stub).toContain("deploymentKey");
      expect(stub).toContain("new Response('mine')");
      const message = out.join("\n");
      expect(message).toContain("worker-entry.ts.1x.txt");
      // the printed notes carry line numbers, never the app's own text
      expect(message).not.toContain("new Response('mine')");
    });

    test("types.ts lines for converted bindings are dropped and the release's file put back", () => {
      const app = makeApp((dir) => {
        withBinding("      API_KEY: bindings.secret(),")(dir);
        put(
          dir,
          "apps/web/worker/types.ts",
          'export type Env = {\n  readonly API_KEY?: Env["API_KEY"];\n};\n',
        );
      });
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, "apps/web/worker/types.ts")).toBe(RELEASE["apps/web/worker/types.ts"]);
      expect(existsSync(join(app, "docs/app/migration-2-0/worker-types.ts.1x.txt"))).toBe(false);
    });

    test("types.ts with anything else changed is kept in a file of its own", () => {
      const app = makeApp((dir) =>
        put(dir, "apps/web/worker/types.ts", "export type Env = { X: 1 };\n"),
      );
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, "apps/web/worker/types.ts")).toBe(RELEASE["apps/web/worker/types.ts"]);
      expect(read(app, "docs/app/migration-2-0/worker-types.ts.1x.txt")).toContain("X: 1");
    });

    test("a bucket keeps its 1.x stack id and name, and alchemy.run.ts is put back by itself", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(dir, "alchemy.run.ts", `${read(dir, "alchemy.run.ts")}${declarations}`);
      });
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(0);
      expect(read(app, "alchemy.run.ts")).toBe(releaseAlchemy);
      const infra = read(app, STASH_PATH);
      expect(infra).toContain('Cloudflare.R2.Bucket("UploadsProduction"');
      expect(infra).toContain('"u-production"');
      expect(infra).toContain("Alchemy.RemovalPolicy.retain(context.isProduction)");
      // the Preview bucket stays declared in production, bound to nothing, with the retain policy
      expect(infra).toContain('Cloudflare.R2.Bucket("UploadsPreview"');
      expect(infra).toContain("if (context.isProduction)");
      expect(infra).toContain("Alchemy.RemovalPolicy.retain()");
      expect(infra).not.toMatch(/UPLOADS: .*[Pp]review/);
      const message = out.join("\n");
      expect(message).toContain("UploadsPreview");
      expect(message).toContain("stays until you remove it on purpose");
      expect(message).toContain("infra:plan");
    });

    test("alchemy.run.ts with another change is kept in a file of its own", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(
          dir,
          "alchemy.run.ts",
          `${read(dir, "alchemy.run.ts")}${declarations}export const other = 1;\n`,
        );
      });
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, "alchemy.run.ts")).toBe(releaseAlchemy);
      expect(read(app, "docs/app/migration-2-0/alchemy.run.ts.1x.txt")).toContain("other = 1");
    });

    test("a bucket with no declaration the migration can read is refused before anything is staged", () => {
      const app = makeApp(withBinding(`      ${r2}`));
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(tree(app)).toBe("");
      const message = out.join("\n");
      expect(message).toContain("UPLOADS (bucket u-production)");
      expect(message).toContain('the plain string "u-production"');
    });

    test("a declaration whose name is an expression it does not understand is refused", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(
          dir,
          "alchemy.run.ts",
          `${read(dir, "alchemy.run.ts")}const a = yield* Cloudflare.R2.Bucket("UploadsProduction", { name: prefix + "u-production" });\n`,
        );
      });
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(tree(app)).toBe("");
      expect(out.join("\n")).toContain("Declarations it could not read: UploadsProduction");
    });

    test("names built from ${stackName} keep their ids", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(
          dir,
          "alchemy.run.ts",
          `${read(dir, "alchemy.run.ts")}const a = yield* Cloudflare.R2.Bucket("UploadsProduction", {\n  name: \`\${stackName}-u-production\`.replace("x", "y"),\n});\n`,
        );
      });
      expect(before({ app, kit, ...quiet() })).toBe(1);
      const ok = makeApp((dir) => {
        withBinding('      UPLOADS: bindings.r2({ name: "chores-u" }),')(dir);
        put(
          dir,
          "alchemy.run.ts",
          `${read(dir, "alchemy.run.ts")}const a = yield* Cloudflare.R2.Bucket("UploadsProduction", {\n  name: \`\${stackName}-u\`,\n});\nvoid a;\n`,
        );
      });
      expect(before({ app: ok, kit, ...quiet() })).toBe(0);
      expect(read(ok, STASH_PATH)).toContain('Cloudflare.R2.Bucket("UploadsProduction"');
    });

    test("an option beyond name is refused, naming the key and how to carry it over", () => {
      const app = makeApp((dir) => {
        withBinding('      UPLOADS: bindings.r2({ name: "u" }),')(dir);
        put(
          dir,
          "alchemy.run.ts",
          `${read(dir, "alchemy.run.ts")}const a = yield* Cloudflare.R2.Bucket("Uploads", { name: "u", locationHint: "weur" });\n`,
        );
      });
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(tree(app)).toBe("");
      const message = out.join("\n");
      expect(message).toContain("`locationHint`");
      expect(message).toContain("keeping the stack id Uploads");
      expect(message).toContain("infra/app.ts");
    });

    const hinted = (
      production,
      preview,
    ) => `const uploadsProduction = yield* Cloudflare.R2.Bucket("UploadsProduction", {
  name: "u-production",${production ? ' locationHint: "weur",' : ""}
});
const uploadsPreview = yield* Cloudflare.R2.Bucket("UploadsPreview", {
  name: "u-preview",${preview ? ' locationHint: "weur",' : ""}
});
void [uploadsProduction, uploadsPreview];
`;
    const hintedApp = (production, preview) =>
      makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(dir, "alchemy.run.ts", `${read(dir, "alchemy.run.ts")}${hinted(production, preview)}`);
      });

    test("options on both twins: each is refused with steps for its own shape", () => {
      const app = hintedApp(true, true);
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(tree(app)).toBe("");
      const message = out.join("\n");
      expect(message).toContain("its declaration UploadsProduction");
      expect(message).toContain("its declaration UploadsPreview");
      expect(message).toContain("only under `if (context.isProduction)");
      expect(message).toContain("never be returned in `env`");
      expect(message).toContain("Its 1.x Preview twin UploadsPreview is declared too");
    });

    test("options only on the production twin: it names the Preview twin to carry over the same way", () => {
      const app = hintedApp(true, false);
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      const message = out.join("\n");
      expect(message).toContain("its declaration UploadsProduction");
      expect(message).not.toContain("its declaration UploadsPreview");
      expect(message).toContain("Its 1.x Preview twin UploadsPreview is declared too");
      expect(message).toContain("retain(context.isProduction)");
    });

    test("a Preview name that appears in alchemy.run.ts but is not a readable declaration is refused", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(
          dir,
          "alchemy.run.ts",
          `${read(dir, "alchemy.run.ts")}const p = yield* Cloudflare.R2.Bucket("UploadsProduction", { name: "u-production" });\nconst q = makeBucket("UploadsPreview", "u-preview");\nvoid [p, q];\n`,
        );
      });
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(out.join("\n")).toContain('Cloudflare.R2.Bucket("Id", { name: ... })');
    });

    test("alchemy.run.ts is always saved when it is put back", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(dir, "alchemy.run.ts", `${read(dir, "alchemy.run.ts")}${declarations}`);
      });
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, "docs/app/migration-2-0/alchemy.run.ts.1x.txt")).toContain(
        "UploadsProduction",
      );
    });

    test("an update stopped part way and run again keeps the stack ids and the notes", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(dir, "alchemy.run.ts", `${read(dir, "alchemy.run.ts")}${declarations}`);
      });
      expect(before({ app, kit, ...quiet() })).toBe(0);
      const stash = read(app, STASH_PATH);
      git(app, "commit", "-q", "-m", "what the interrupted update left");
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(0);
      expect(read(app, STASH_PATH)).toBe(stash);
      expect(stash).toContain('"UploadsProduction"');
      expect(stash).toContain('"UploadsPreview"');
      expect(read(app, "docs/app/migration-2-0.md")).toContain("UploadsPreview");
    });

    test("a stash that disagrees with what is read now is refused, never overwritten", () => {
      const app = makeApp((dir) => {
        withBinding(`      ${r2}`)(dir);
        put(dir, "alchemy.run.ts", `${read(dir, "alchemy.run.ts")}${declarations}`);
      });
      expect(before({ app, kit, ...quiet() })).toBe(0);
      const stash = read(app, STASH_PATH);
      git(app, "commit", "-q", "-m", "interrupted");
      put(
        app,
        "alchemy.run.ts",
        `${read(app, "alchemy.run.ts")}${declarations.replaceAll("UploadsProduction", "Renamed")}`,
      );
      git(app, "commit", "-q", "-am", "the author re-adds declarations under other ids");
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(read(app, STASH_PATH)).toBe(stash);
      expect(out.join("\n")).toContain("does not overwrite a stash");
    });

    test("printed paths are quoted for fish, and a quote in a name is escaped", () => {
      expect(fishQuote("apps/web/src/pages/a b.tsx")).toBe("'apps/web/src/pages/a b.tsx'");
      expect(fishQuote("it's")).toBe("'it\\'s'");
    });

    test("findDeclarations reads strings and ${stackName} templates, and lists the keys of each", () => {
      const text = `${declarations}const t = yield* Cloudflare.R2.Bucket("Templ", {
  name: \`\${stackName}-files\`,
  locationHint: "weur",
});
const x = yield* Cloudflare.Queues.Queue("Other", { name: prefix + "q" });
`;
      const found = findDeclarations(text, "chores");
      expect(found.map((d) => [d.id, d.name, d.keys.join(",")])).toEqual([
        ["UploadsProduction", "u-production", "name"],
        ["UploadsPreview", "u-preview", "name"],
        ["Templ", "chores-files", "name,locationHint"],
        ["Other", undefined, "name"],
      ]);
      const rest = withoutDeclarations(declarations, found.slice(0, 1));
      expect(rest).not.toContain("UploadsProduction");
      expect(rest).toContain("UploadsPreview");
    });

    test("a navigation group is moved into an owned file with its icon import", () => {
      const app = makeApp((dir) =>
        put(
          dir,
          "apps/web/src/lib/navigation.ts",
          `import { Broom } from "@phosphor-icons/react";
export const primaryNavigation = [
  { label: "Household", items: [{ href: "/chores", label: "Chores", icon: Broom }] },
];
`,
        ),
      );
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, "apps/web/src/lib/navigation.ts")).toBe(
        RELEASE["apps/web/src/lib/navigation.ts"],
      );
      const stub = read(app, "apps/web/src/app/migrated-navigation.ts");
      expect(stub).toContain("export const migratedNavigation");
      expect(stub).toContain('import { Broom } from "@phosphor-icons/react"');
      expect(stub).toContain('"/chores"');
    });

    test("a navigation file the migration cannot read safely is kept, with the added lines in the stub", () => {
      const app = makeApp((dir) =>
        put(dir, "apps/web/src/lib/navigation.ts", "export const primaryNavigation = [1];\n"),
      );
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(0);
      expect(read(app, "apps/web/src/lib/navigation.ts")).toBe(
        RELEASE["apps/web/src/lib/navigation.ts"],
      );
      expect(read(app, "docs/app/migration-2-0/src-lib-navigation.ts.1x.txt")).toContain("[1]");
      expect(read(app, "apps/web/src/app/migrated-navigation.ts")).toContain("[1]");
      expect(out.join("\n")).toContain("appNavigation");
    });

    test.each([
      ["a style", "apps/web/src/style.css", "body { color: red }\n", "src-style.css.1x.txt"],
      [
        "the landing route",
        "apps/web/src/routes/index.tsx",
        "export const Route = 'mine';\n",
        "src-routes-index.tsx.1x.txt",
      ],
    ])("%s is kept in a file of its own and the release's put back", (_name, path, text, saved) => {
      const app = makeApp((dir) => put(dir, path, text));
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, path)).toBe(RELEASE[path]);
      expect(read(app, `docs/app/migration-2-0/${saved}`)).toBe(text);
    });

    test("a page and a library file 1.x put in pages/ and lib/ get owned copies, and the originals stay", () => {
      const app = makeApp((dir) => {
        put(dir, "apps/web/src/lib/chores-data.ts", "export const CHORES = [];\n");
        put(
          dir,
          "apps/web/src/pages/chores-page.tsx",
          'import { PatternCard } from "./pattern-parts.tsx";\nimport { CHORES } from "../lib/chores-data.ts";\nexport const ChoresPage = [PatternCard, CHORES];\n',
        );
        put(
          dir,
          "apps/web/src/routes/chores.tsx",
          'import { ChoresPage } from "../pages/chores-page.tsx";\nexport const Route = ChoresPage;\n',
        );
      });
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(0);
      const copy = read(app, "apps/web/src/app/pages/chores-page.tsx");
      expect(copy).toContain('"../demo/pages/pattern-parts.tsx"');
      expect(copy).toContain('"../lib/chores-data.ts"');
      expect(existsSync(join(app, "apps/web/src/app/lib/chores-data.ts"))).toBe(true);
      expect(read(app, "apps/web/src/routes/chores.tsx")).toContain(
        '"../app/pages/chores-page.tsx"',
      );
      expect(existsSync(join(app, "apps/web/src/pages/chores-page.tsx"))).toBe(true);
      expect(out.join("\n")).toContain(
        "git rm -f 'apps/web/src/lib/chores-data.ts' 'apps/web/src/pages/chores-page.tsx'",
      );
    });

    test("an edited landing page is copied to the demo folder before the update deletes it", () => {
      const edited = "export const LandingPage = 'my landing';\n";
      const app = makeApp((dir) => put(dir, "apps/web/src/pages/landing-page.tsx", edited));
      expect(before({ app, kit, ...quiet() })).toBe(0);
      expect(read(app, "apps/web/src/app/demo/pages/landing-page.tsx")).toBe(edited);
    });

    test.each([
      ["a ?raw import", 'import text from "../pages/pattern-parts.tsx?raw";\n', "?raw"],
      ["a root-absolute import", 'import "/src/pages/pattern-parts.tsx";\n', "root-absolute"],
    ])(
      "%s of a demo file stops the update and names the file and line",
      (_name, line, fragment) => {
        const app = makeApp((dir) => put(dir, "apps/web/src/routes/raw.tsx", `\n${line}`));
        const { out, ...io } = quiet();
        expect(before({ app, kit, ...io })).toBe(1);
        expect(tree(app)).toBe("");
        expect(out.join("\n")).toContain("apps/web/src/routes/raw.tsx:2");
        expect(out.join("\n")).toContain(fragment);
      },
    );

    test("a Cloudflare credential bound as a secret stops the update", () => {
      const app = makeApp(withBinding("      CLOUDFLARE_API_TOKEN: bindings.secret(),"));
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      expect(tree(app)).toBe("");
      expect(out.join("\n")).toContain("CLOUDFLARE_API_TOKEN");
    });

    test("a write through a symbolic link in a parent folder is refused, and nothing lands outside the app", () => {
      const outside = tmp("outside");
      const app = makeApp((dir) => {
        put(
          dir,
          "apps/web/src/pages/chores-page.tsx",
          'import { PatternCard } from "./pattern-parts.tsx";\nexport const C = PatternCard;\n',
        );
      });
      symlinkSync(outside, join(app, "apps/web/src/app"));
      expect(() => before({ app, kit, ...quiet() })).toThrow(/symbolic link/);
      expect(readdirSync(outside)).toEqual([]);
    });
  });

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
    expect(after({ app, kit, ...io })).toBe(0);
    expect(read(app, "infra/app.ts")).toBe(read(app, STASH_PATH));
    expect(JSON.parse(read(app, "kit-app.json")).kit.tag).toBe("v2.0.0");
    expect(out.join("\n")).toContain("vp run ready");
  });

  describe("the kit's eval commands, which an app has no folder for", () => {
    const pkg = `{
  "name": "chores",
  "scripts": {
    "ready": "vp check",
    "evals": "node evals/run.mjs",
    "evals:graders": "vp -C evals run test:graders",
    "test": "vp test"
  }
}
`;
    const workspace = "packages:\n  - apps/*\n  - tooling/*\n  - evals\n\ncatalogMode: prefer\n";

    test("the update's eval scripts and workspace entry are removed, and nothing else is", () => {
      const app = updated({ "package.json": pkg, "pnpm-workspace.yaml": workspace });
      const { out, ...io } = quiet();
      expect(after({ app, kit, ...io })).toBe(0);
      expect(JSON.parse(read(app, "package.json")).scripts).toEqual({
        ready: "vp check",
        test: "vp test",
      });
      expect(read(app, "pnpm-workspace.yaml")).toBe(
        "packages:\n  - apps/*\n  - tooling/*\n\ncatalogMode: prefer\n",
      );
      expect(out.join("\n")).toContain("eval commands");
    });

    test("a script list that ends with an eval script keeps valid JSON", () => {
      const last = pkg
        .replace('    "test": "vp test"\n', "")
        .replace('"vp -C evals run test:graders",', '"vp -C evals run test:graders"');
      const app = updated({ "package.json": last });
      after({ app, kit, ...quiet() });
      expect(JSON.parse(read(app, "package.json")).scripts).toEqual({ ready: "vp check" });
    });

    test("a package.json that holds conflict markers still loses them, and keeps its markers", () => {
      const conflicted = pkg.replace(
        '  "name": "chores",\n',
        '<<<<<<< before updating\n  "name": "chores",\n=======\n  "name": "kit",\n>>>>>>> after updating\n',
      );
      const app = updated({ "package.json": conflicted });
      after({ app, kit, ...quiet() });
      const text = read(app, "package.json");
      expect(text).not.toContain('"evals"');
      expect(text).toContain("<<<<<<< before updating");
    });

    test("an app that has an evals folder keeps the scripts", () => {
      const app = updated({ "package.json": pkg, "evals/run.mjs": "// mine\n" });
      after({ app, kit, ...quiet() });
      expect(read(app, "package.json")).toBe(pkg);
    });
  });

  test("an infra/app.ts the person already changed is not replaced", () => {
    const app = updated({ "infra/app.ts": "export default function appInfra() { return 1; }\n" });
    const { out, ...io } = quiet();
    expect(after({ app, kit, ...io })).toBe(1);
    expect(read(app, "infra/app.ts")).toBe("export default function appInfra() { return 1; }\n");
    expect(out.join("\n")).toContain(STASH_PATH);
  });

  test("running it twice changes nothing", () => {
    const app = updated();
    after({ app, kit, ...quiet() });
    const first = [read(app, "infra/app.ts"), read(app, "kit-app.json")];
    after({ app, kit, ...quiet() });
    expect([read(app, "infra/app.ts"), read(app, "kit-app.json")]).toEqual(first);
  });

  test("with no marker, nothing runs: a later update leaves infra/app.ts, and says nothing", () => {
    const app = updated();
    expect(after({ app, kit, ...quiet() })).toBe(0);
    // the author empties infra/app.ts, then updates again
    const empty =
      "export default function appInfra() {\n  return Effect.succeed({ env: {} });\n}\n";
    put(app, "infra/app.ts", empty);
    const { out, ...io } = quiet();
    expect(after({ app, kit, ...io })).toBe(0);
    expect(read(app, "infra/app.ts")).toBe(empty);
    expect(out).toEqual([]);
  });

  test("an infra/app.ts the author edited after the migration survives a later update", () => {
    const app = updated();
    after({ app, kit, ...quiet() });
    const mine = `${read(app, "infra/app.ts")}// mine\n`;
    put(app, "infra/app.ts", mine);
    after({ app, kit, ...quiet() });
    expect(read(app, "infra/app.ts")).toBe(mine);
  });

  test("the marker is consumed and unstaged", () => {
    const app = updated();
    expect(existsSync(join(app, PENDING_PATH))).toBe(true);
    after({ app, kit, ...quiet() });
    expect(existsSync(join(app, PENDING_PATH))).toBe(false);
    expect(git(app, "ls-files", "--", PENDING_PATH)).toBe("");
  });

  test("the stubs are listed in the kit's empty routes and navigation", () => {
    const app = updated({
      "apps/web/worker/app/routes.ts":
        'import type { AppUser } from "x";\n\nexport const appRoutes: readonly AppRouteHandler[] = [];\n',
      "apps/web/src/app/navigation.ts":
        'import type { PrimaryNavGroup } from "@secretcity/ui";\n\nexport const appNavigation: readonly PrimaryNavGroup[] = [];\n',
      "apps/web/worker/app/migrated-routes.ts": "export const migratedRoutes = [];\n",
      "apps/web/src/app/migrated-navigation.ts": "export const migratedNavigation = [];\n",
    });
    after({ app, kit, ...quiet() });
    expect(read(app, "apps/web/worker/app/routes.ts")).toContain("= [...migratedRoutes];");
    expect(read(app, "apps/web/worker/app/routes.ts")).toContain(
      'import { migratedRoutes } from "./migrated-routes.ts";',
    );
    expect(read(app, "apps/web/src/app/navigation.ts")).toContain("= [...migratedNavigation];");
  });

  test("kit.tag is a real tag, or the shape of one with a note naming the commit", () => {
    expect(tagFor({ answers: { commit: "v2.0.0" }, kit })).toEqual({ value: "v2.0.0" });
    const untagged = tagFor({ answers: { commit: "v1.2.0-5-gabc" }, kit });
    expect(untagged.value).toBe("v2.0.0");
    expect(untagged.note).toContain("not a tag in the kit yet");
    expect(untagged.note).toContain(git(kit, "rev-parse", "HEAD").trim());
  });

  test("conflict markers the update left are listed", () => {
    const app = updated({
      "apps/web/src/x.ts": "<<<<<<< before updating\na\n=======\nb\n>>>>>>> after updating\n",
    });
    git(app, "add", "-A");
    const { out, ...io } = quiet();
    after({ app, kit, ...io });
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
