// Review 14 round 2 probes (R3). A tiny kit tagged v1.2.0 from the real 1.2.0 alchemy.run.ts and config;
// Alchemy beta.85's real Plan.make against an in-memory 1.2 production state with fake providers that
// model the real diff and read rules. No network, no account, no Copier.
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
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Database } from "@alchemy.run/cloudflare/D1";
import { Queue } from "@alchemy.run/cloudflare/Queues";
import { Bucket } from "@alchemy.run/cloudflare/R2";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { Stack } from "alchemy/Stack";
import { inMemoryState } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { after, before, PENDING_PATH, STASH_PATH } from "./migrate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const kitRoot = join(here, "../../..");
const folders = [];
afterAll(() => {
  for (const f of folders) rmSync(f, { recursive: true, force: true });
});
const tmp = (name) => {
  const f = mkdtempSync(join(tmpdir(), `review-14-${name}-`));
  folders.push(f);
  return f;
};
const GIT_CONFIG = [
  "-c",
  "user.email=a@example.test",
  "-c",
  "user.name=a",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "tag.gpgsign=false",
];
const git = (cwd, ...args) =>
  execFileSync("git", [...GIT_CONFIG, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
const put = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (root, path) => readFileSync(join(root, path), "utf8");
const quiet = () => {
  const out = [];
  return { out, log: (m) => out.push(m), error: (m) => out.push(m) };
};

const RELEASE = {
  "service.yaml": 'id: kit-demo\nbrand:\n  name: "Kit demo"\n',
  "apps/web/cloudflare.config.ts": readFileSync(
    join(here, "fixtures/cloudflare.config.ts.txt"),
    "utf8",
  ),
  "alchemy.run.ts": readFileSync(
    join(kitRoot, "tooling/kit/fixtures/kit-1.2.0-alchemy.run.ts.txt"),
    "utf8",
  ),
  "apps/web/worker/types.ts": "export type Env = {};\n",
};
function makeKit() {
  const kit = tmp("kit");
  git(kit, "init", "-q", "-b", "main");
  for (const [p, t] of Object.entries(RELEASE)) put(kit, p, t);
  git(kit, "add", "-A");
  git(kit, "commit", "-q", "-m", "1.2.0");
  git(kit, "tag", "-m", "1.2.0", "v1.2.0");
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
const kit = makeKit();

const ANCHOR = "    // Cloudflare Access in front of the Worker and its Preview URLs.";
/** 1.2's add-resource step 1: names built from stackName; step 2: literal names in the config. */
const SKILL = `    const uploadsProduction = yield* Cloudflare.R2.Bucket("UploadsProduction", {
      name: \`\${stackName}-uploads-production\`,
    });
    const uploadsPreview = yield* Cloudflare.R2.Bucket("UploadsPreview", {
      name: \`\${stackName}-uploads-preview\`,
    });
    const jobsProduction = yield* Cloudflare.Queues.Queue("JobsProduction", {
      name: \`\${stackName}-jobs-production\`,
    });
    const jobsPreview = yield* Cloudflare.Queues.Queue("JobsPreview", {
      name: \`\${stackName}-jobs-preview\`,
    });
`;
const LITERAL = SKILL.replace(/`\$\{stackName\}-([a-z-]+)`/g, '"chores-$1"');
const BINDINGS = `      UPLOADS: bindings.r2(
        ctx.isPreview ? { name: "chores-uploads-preview" } : { name: "chores-uploads-production" },
      ),
      JOBS: bindings.queue(
        ctx.isPreview ? { name: "chores-jobs-preview" } : { name: "chores-jobs-production" },
      ),
`;
function makeApp(declarations, bindings = BINDINGS) {
  const app = tmp("app");
  git(app, "init", "-q", "-b", "main");
  for (const [p, t] of Object.entries(RELEASE)) put(app, p, t.replaceAll("kit-demo", "chores"));
  put(
    app,
    ".copier-answers.yml",
    "_commit: v1.2.0\n_src_path: https://github.com/example/kit.git\n",
  );
  put(
    app,
    "alchemy.run.ts",
    read(app, "alchemy.run.ts").replace(ANCHOR, `${declarations}\n${ANCHOR}`),
  );
  const config = read(app, "apps/web/cloudflare.config.ts");
  put(
    app,
    "apps/web/cloudflare.config.ts",
    config.replace("      DB: bindings.d1(", `${bindings}      DB: bindings.d1(`),
  );
  git(app, "add", "-A");
  git(app, "commit", "-q", "-m", "app");
  return app;
}
const ids = (infra) =>
  [...infra.matchAll(/(?:R2\.Bucket|Queues\.Queue)\("(\w+)"/g)].map((m) => m[1]).sort();

const ACCOUNT = "acc";
const physical = new Set([
  "chores-users-production",
  "chores-users-preview",
  "chores-uploads-production",
  "chores-uploads-preview",
  "chores-jobs-production",
  "chores-jobs-preview",
]);
const removed = [];
const d1 = Provider.succeed(Database, {
  stables: ["databaseId", "accountId"],
  diff: ({ olds = {}, news = {}, output }) =>
    Effect.sync(() =>
      news.name !== undefined && news.name !== (output?.databaseName ?? olds.name)
        ? { action: "replace" }
        : undefined,
    ),
  read: ({ olds, output }) =>
    Effect.sync(() => {
      const n = output?.databaseName ?? olds?.name;
      return physical.has(n)
        ? { databaseId: `id-${n}`, databaseName: n, accountId: ACCOUNT }
        : undefined;
    }),
  reconcile: ({ news }) =>
    Effect.sync(() => ({
      databaseId: `id-${news.name}`,
      databaseName: news.name,
      accountId: ACCOUNT,
    })),
  delete: ({ output }) => Effect.sync(() => void removed.push(output.databaseName)),
});
// R2 beta.85 (lib/R2/Bucket.js diff): a name, jurisdiction or locationHint change is a replace; read finds by name.
const r2 = Provider.succeed(Bucket, {
  diff: ({ olds = {}, news = {}, output }) =>
    Effect.sync(() =>
      (news.name ?? output?.bucketName) !== (output?.bucketName ?? olds.name) ||
      olds.locationHint !== news.locationHint
        ? { action: "replace" }
        : undefined,
    ),
  read: ({ olds, output }) =>
    Effect.sync(() => {
      const n = output?.bucketName ?? olds?.name;
      return physical.has(n) ? { bucketName: n, accountId: ACCOUNT } : undefined;
    }),
  reconcile: ({ news }) => Effect.sync(() => ({ bucketName: news.name, accountId: ACCOUNT })),
  delete: ({ output }) => Effect.sync(() => void removed.push(output.bucketName)),
});
// Queues beta.85 (lib/Queues/Queue.js diff): a name change is a replace; read finds by name.
const queue = Provider.succeed(Queue, {
  stables: ["queueId", "accountId"],
  diff: ({ olds = {}, news = {}, output }) =>
    Effect.sync(() =>
      (news.name ?? output?.queueName) !== (output?.queueName ?? olds.name)
        ? { action: "replace" }
        : undefined,
    ),
  read: ({ olds, output }) =>
    Effect.sync(() => {
      const n = output?.queueName ?? olds?.name;
      return physical.has(n) ? { queueId: `q-${n}`, queueName: n, accountId: ACCOUNT } : undefined;
    }),
  reconcile: ({ news }) =>
    Effect.sync(() => ({ queueId: `q-${news.name}`, queueName: news.name, accountId: ACCOUNT })),
  delete: ({ output }) => Effect.sync(() => void removed.push(output.queueName)),
});
const row = (logicalId, type, props, attr) => ({
  kind: "resource",
  resourceType: type,
  namespace: undefined,
  fqn: logicalId,
  logicalId,
  instanceId: `i-${logicalId}`,
  providerVersion: 0,
  status: "created",
  downstream: [],
  bindings: [],
  props,
  attr,
  providerMode: "live",
});
/** The production state of a 1.2 app that followed add-resource (beta.85 default policy: destroy). */
const state12 = (extra = {}) => ({
  app: {
    prod: {
      UsersProduction: row(
        "UsersProduction",
        "Cloudflare.D1Database",
        { name: "chores-users-production", migrations: "./migrations" },
        { databaseId: "id-p", databaseName: "chores-users-production", accountId: ACCOUNT },
      ),
      UsersPreview: row(
        "UsersPreview",
        "Cloudflare.D1Database",
        { name: "chores-users-preview", migrations: "./migrations" },
        { databaseId: "id-v", databaseName: "chores-users-preview", accountId: ACCOUNT },
      ),
      UploadsProduction: row(
        "UploadsProduction",
        "Cloudflare.R2.Bucket",
        { name: "chores-uploads-production", ...extra },
        { bucketName: "chores-uploads-production", accountId: ACCOUNT },
      ),
      UploadsPreview: row(
        "UploadsPreview",
        "Cloudflare.R2.Bucket",
        { name: "chores-uploads-preview" },
        { bucketName: "chores-uploads-preview", accountId: ACCOUNT },
      ),
      JobsProduction: row(
        "JobsProduction",
        "Cloudflare.Queues.Queue",
        { name: "chores-jobs-production" },
        { queueId: "q1", queueName: "chores-jobs-production", accountId: ACCOUNT },
      ),
      JobsPreview: row(
        "JobsPreview",
        "Cloudflare.Queues.Queue",
        { name: "chores-jobs-preview" },
        { queueId: "q2", queueName: "chores-jobs-preview", accountId: ACCOUNT },
      ),
    },
  },
});
/** The converted infra/app.ts as a function: imports and the type annotation stripped, the real Alchemy namespaces passed in. */
function appInfraFrom(text) {
  const body = text
    .split("\n")
    .filter((l) => !/^import\b/.test(l))
    .join("\n")
    .replace(
      "export default function appInfra(context: AppInfraContext)",
      "function appInfra(context)",
    );
  return new Function("Alchemy", "Cloudflare", "Effect", `${body}\nreturn appInfra;`)(
    Alchemy,
    Cloudflare,
    Effect,
  );
}
/** Plans the 2.0 production stack: the kit's D1 declarations as alchemy.run.ts writes them, plus the app's infra/app.ts. */
async function planFirst20(infraText, seed) {
  const appInfra = appInfraFrom(infraText);
  const program = Effect.gen(function* () {
    yield* Database("UsersProduction", {
      name: "chores-users-production",
      migrations: "./migrations",
    }).pipe(Alchemy.RemovalPolicy.retain(true));
    yield* Database("UsersPreview", {
      name: "chores-users-preview",
      migrations: "./migrations",
    }).pipe(Alchemy.RemovalPolicy.retain());
    yield* appInfra({
      stage: "prod",
      isProduction: true,
      isLocal: false,
      name: (n) => `chores-prod-${n}`,
      secret: () => Effect.succeed("redacted"),
    });
  });
  const spec = {
    name: "app",
    stage: "prod",
    resources: {},
    bindings: {},
    actions: {},
    output: undefined,
  };
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      yield* program.pipe(Effect.provideService(Stack, spec));
      return yield* Plan.make(spec);
    }).pipe(Effect.provide(Layer.mergeAll(d1, r2, queue, inMemoryState(seed))), Effect.scoped),
  );
  const actions = {};
  for (const [fqn, node] of Object.entries(result.resources ?? {})) actions[fqn] = node.action;
  for (const [fqn, node] of Object.entries(result.deletions ?? {})) actions[fqn] = node.action;
  return actions;
}
const harmful = (actions) =>
  Object.entries(actions).filter(([, a]) => !["noop", "update"].includes(a));
const ALL = ["JobsPreview", "JobsProduction", "UploadsPreview", "UploadsProduction"];

describe("B1: stack ids and names, for an app that followed 1.2's add-resource", () => {
  test("control: literal names keep every 1.x stack id, Preview twins retained", () => {
    const app = makeApp(LITERAL);
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(ids(read(app, STASH_PATH))).toEqual(ALL);
  });
  test("control: the literal-name conversion plans no delete, replace, adopt or create", async () => {
    const app = makeApp(LITERAL);
    before({ app, kit, ...quiet() });
    expect(harmful(await planFirst20(read(app, STASH_PATH), state12()))).toEqual([]);
  });
  test("PROBE: names built from stackName (as 1.2's skill says) keep every 1.x stack id", () => {
    const app = makeApp(SKILL);
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(ids(read(app, STASH_PATH))).toEqual(ALL);
  });
  test("PROBE: the stackName conversion plans no delete, replace, adopt or create", async () => {
    const app = makeApp(SKILL);
    if (before({ app, kit, ...quiet() }) !== 0) return; // a refusal is an acceptable fix
    expect(harmful(await planFirst20(read(app, STASH_PATH), state12()))).toEqual([]);
  });
  test("PROBE: the migration never says a declared Preview resource is outside the state", () => {
    const app = makeApp(SKILL);
    const { out, ...io } = quiet();
    before({ app, kit, ...io });
    expect(out.join("\n")).not.toContain("nothing in this stack's state names it");
  });
  test("control: a renamed variable, a name outside the pattern and a second bucket keep their ids", () => {
    const app = makeApp(
      `    const avatars = yield* Cloudflare.R2.Bucket("AvatarStore", {\n      name: "household-avatars",\n    });\n    const second = yield* Cloudflare.R2.Bucket("SecondBucket", { name: 'chores-second' });\n    void [avatars, second];\n`,
      `      AVATARS: bindings.r2({ name: "household-avatars" }),\n      SECOND: bindings.r2({ name: "chores-second" }),\n`,
    );
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(ids(read(app, STASH_PATH))).toEqual(["AvatarStore", "SecondBucket"]);
  });
  test("PROBE: a bucket option beyond name (locationHint) is neither dropped nor planned as a replace", async () => {
    const app = makeApp(
      LITERAL.replace(
        'name: "chores-uploads-production",',
        'name: "chores-uploads-production",\n      locationHint: "weur",',
      ),
    );
    if (before({ app, kit, ...quiet() }) !== 0) return; // a refusal that names the option is an acceptable fix
    expect(existsSync(join(app, "docs/app/migration-2-0/alchemy.run.ts.1x.txt"))).toBe(true);
    const actions = await planFirst20(read(app, STASH_PATH), state12({ locationHint: "weur" }));
    expect(actions.UploadsProduction).toBe("noop");
  });
});

describe("B4: an interrupted update", () => {
  test("PROBE: stopped at Copier's question, committed, updated again: the 1.x stack ids stay", () => {
    const app = makeApp(LITERAL);
    expect(before({ app, kit, ...quiet() })).toBe(0);
    git(app, "commit", "-q", "-m", "what the interrupted update left");
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(ids(read(app, STASH_PATH))).toEqual(ALL);
  });
  test("control: after without the marker writes nothing, even with a stash present", () => {
    const app = makeApp(LITERAL);
    before({ app, kit, ...quiet() });
    rmSync(join(app, PENDING_PATH));
    put(app, "infra/app.ts", "return Effect.succeed({ env: {} });\n");
    expect(after({ app, kit, ...quiet() })).toBe(0);
    expect(read(app, "infra/app.ts")).toBe("return Effect.succeed({ env: {} });\n");
  });
});

// Review 14 round 4: a declaration with options is refused; the person follows the printed steps to the end,
// writes infra/app.ts by hand as the message says, and the first 2.0 plan must touch nothing.
describe("round 4: the hand steps of the options refusal, through to Plan.make", () => {
  const UPLOADS_BINDING = BINDINGS.slice(0, BINDINGS.indexOf("      JOBS:"));
  const hinted = (both) =>
    LITERAL.replace(
      'name: "chores-uploads-production",',
      'name: "chores-uploads-production",\n      locationHint: "weur",',
    ).replace(
      'name: "chores-uploads-preview",',
      both
        ? 'name: "chores-uploads-preview",\n      locationHint: "weur",'
        : 'name: "chores-uploads-preview",',
    );
  const declarationOf = (text, id) => {
    const start = text.indexOf(`    const ${id[0].toLowerCase()}${id.slice(1)} = yield*`);
    return text.slice(start, text.indexOf("    });\n", start) + "    });\n".length);
  };
  /** The printed steps: delete the binding and the declaration(s), commit, update; then write infra/app.ts by hand. */
  function followSteps(app, both, carryTwin) {
    const original = read(app, "alchemy.run.ts");
    const production = declarationOf(original, "UploadsProduction");
    const preview = declarationOf(original, "UploadsPreview");
    put(
      app,
      "apps/web/cloudflare.config.ts",
      read(app, "apps/web/cloudflare.config.ts").replace(UPLOADS_BINDING, ""),
    );
    let stripped = original.replace(production, "");
    if (both) stripped = stripped.replace(preview, "");
    put(app, "alchemy.run.ts", stripped);
    git(app, "add", "-A");
    git(app, "commit", "-q", "-m", "carry UPLOADS by hand, as the refusal says");
    const second = before({ app, kit, ...quiet() });
    const hint = 'locationHint: "weur", ';
    const byHand = [
      '    const uploads = yield* Cloudflare.R2.Bucket("UploadsProduction", {',
      `      name: "chores-uploads-production", ${hint}`,
      "    }).pipe(Alchemy.RemovalPolicy.retain(context.isProduction));",
      ...(carryTwin
        ? [
            "    if (context.isProduction) {",
            '      yield* Cloudflare.R2.Bucket("UploadsPreview", {',
            `        name: "chores-uploads-preview", ${both ? hint : ""}`,
            "      }).pipe(Alchemy.RemovalPolicy.retain());",
            "    }",
          ]
        : []),
    ].join("\n");
    const stash = read(app, STASH_PATH);
    const infra = stash
      .replace("    return {", `${byHand}\n    return {`)
      .replace(/env: \{ /, "env: { UPLOADS: uploads, ");
    return { second, infra };
  }
  const seedWith = (both) => {
    const seed = state12({ locationHint: "weur" });
    if (both) seed.app.prod.UploadsPreview.props.locationHint = "weur";
    return seed;
  };

  for (const both of [false, true]) {
    const label = both ? "both twins hinted" : "production hinted only";
    test(`${label}: refused, each message right for its twin`, () => {
      const app = makeApp(hinted(both));
      const { out, ...io } = quiet();
      expect(before({ app, kit, ...io })).toBe(1);
      const text = out.join("\n");
      expect(text).toContain("Its 1.x Preview twin UploadsPreview is declared too");
      const previewMessage = text
        .split("\n- ")
        .find((m) => m.includes("its declaration UploadsPreview"));
      if (both) {
        expect(previewMessage).toContain("must never be returned in `env`");
        expect(previewMessage).not.toContain("return it in `env` as UPLOADS");
      } else expect(previewMessage).toBeUndefined();
      expect(tree(app)).toBe("");
    });

    test(`${label}: the steps followed to the end plan no delete, replace, adopt or create`, async () => {
      const app = makeApp(hinted(both));
      before({ app, kit, ...quiet() });
      git(app, "checkout", "-q", "--", ".");
      const { second, infra } = followSteps(app, both, true);
      expect(second).toBe(0);
      expect(harmful(await planFirst20(infra, seedWith(both)))).toEqual([]);
    });

    test(`${label}: control, without the twin the plan deletes UploadsPreview`, async () => {
      const app = makeApp(hinted(both));
      const { infra } = followSteps(app, both, false);
      expect((await planFirst20(infra, seedWith(both))).UploadsPreview).toBe("delete");
    });
  }
});
const tree = (app) => git(app, "status", "--porcelain=v1", "-uall");

describe("round 4: a declaration with a chained .pipe(...)", () => {
  test("the comment and the guide say it is not listed and is refused; what does the code do?", () => {
    const app = makeApp(
      LITERAL.replace(
        'name: "chores-uploads-production",\n    });',
        'name: "chores-uploads-production",\n    }).pipe(Alchemy.RemovalPolicy.retain());',
      ),
    );
    expect(read(app, "alchemy.run.ts")).toContain("}).pipe(Alchemy.RemovalPolicy.retain());");
    const { out, ...io } = quiet();
    const code = before({ app, kit, ...io });
    // As documented (config-conversion.mjs:455-456, docs/migrating-to-2.md:32): refused, nothing changed.
    expect({ code, tree: tree(app) }).toEqual({ code: 1, tree: "" });
  });
});

describe("round 4: what a chained .pipe(...) declaration actually gets", () => {
  test("it keeps every stack id and saves the author's alchemy.run.ts (the outcome is safe)", async () => {
    const app = makeApp(
      LITERAL.replace(
        'name: "chores-uploads-production",\n    });',
        'name: "chores-uploads-production",\n    }).pipe(Alchemy.RemovalPolicy.retain());',
      ),
    );
    expect(before({ app, kit, ...quiet() })).toBe(0);
    expect(ids(read(app, STASH_PATH))).toEqual(ALL);
    expect(read(app, "docs/app/migration-2-0/alchemy.run.ts.1x.txt")).toContain(
      ".pipe(Alchemy.RemovalPolicy.retain())",
    );
    expect(harmful(await planFirst20(read(app, STASH_PATH), state12()))).toEqual([]);
  });
});
