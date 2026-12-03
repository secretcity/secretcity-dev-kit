import { parseDocument } from "yaml";
import type { AppIdentity } from "./options.ts";

/** The template: path (relative to the app folder) to file bytes. */
export type TemplateFiles = ReadonlyMap<string, Uint8Array>;

/** Files the generated app is made of: text the generator writes, bytes it copies. */
export interface BuiltApp {
  readonly text: ReadonlyMap<string, string>;
  readonly binary: ReadonlyMap<string, Uint8Array>;
}

const BINARY_FILE = /\.(?:png|ico|woff2)$/;
const decoder = new TextDecoder();

/** Local state and secret files every baseline app keeps out of Git (BL-705), whatever the root ignores. */
const GITIGNORE_BASELINE_STATE = `
# Cloudflare and Alchemy local state, Worker secrets (baseline BL-705)
.cloudflare/
.alchemy/
.dev.vars
.dev.vars.*
!.dev.vars.example
.env
.env.*
!.env.example
`;

/** The kit's identity record, stored under a name that is not `service.yaml` (see the sync script). */
const SERVICE_YAML_TEMPLATE = "service.yaml.tmpl";

/**
 * The template's own `brand` block (the kit's, or a copy's with its own theme, family and credit).
 * The app keeps every key but its name and tile.
 */
type KitBrand = { name: string; family: string; rest: Record<string, unknown> };

/** The template's stack id and app id, from its service.yaml: the kit's, or an app's own. */
function kitIdsOf(kitServiceYaml: string): { id: string; app: string } {
  const manifest = parseDocument(kitServiceYaml, { uniqueKeys: true }).toJS() ?? {};
  if (typeof manifest.id !== "string" || typeof manifest.app !== "string") {
    throw new Error("create-app: the template's service.yaml has no id or app.");
  }
  return { id: manifest.id, app: manifest.app };
}

function kitBrandOf(kitServiceYaml: string): KitBrand {
  const brand = (parseDocument(kitServiceYaml, { uniqueKeys: true }).toJS() ?? {}).brand ?? {};
  const { name, tile: _tile, family, ...rest } = brand as Record<string, unknown>;
  if (typeof name !== "string" || name === "") {
    throw new Error("create-app: the template's service.yaml has no brand.name.");
  }
  return { name, family: typeof family === "string" ? family : "", rest };
}

function textOf(template: TemplateFiles, path: string): string {
  const bytes = template.get(path);
  if (!bytes)
    throw new Error(
      `create-app: the template has no ${path}; run vp run create-app:sync-template.`,
    );
  return decoder.decode(bytes);
}

/** Replaces `from` in `source`, failing loudly when the template no longer contains it. */
function replaceExpected(source: string, from: string | RegExp, to: string, where: string): string {
  const matches = typeof from === "string" ? source.includes(from) : from.test(source);
  if (!matches) throw new Error(`create-app: ${where} no longer contains ${String(from)}.`);
  return typeof from === "string" ? source.replaceAll(from, to) : source.replace(from, to);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

/**
 * `src/brand.ts`, written as tooling/brand/generate-brand.mjs writes it. The theme label and the
 * footer credit are the template's own (the kit's theme and credit), kept from its brand.ts.
 */
export function brandModule(identity: AppIdentity, templateBrand = "", family = ""): string {
  const familyLine = templateBrand.indexOf("export const APP_FAMILY");
  const afterFamily =
    familyLine === -1 ? "" : templateBrand.slice(templateBrand.indexOf("\n", familyLine) + 1);
  return `// Generated from service.yaml \`brand\` by tooling/brand/generate-brand.mjs. Do not edit.

/** The app's display name, shown beside the tile in the app chrome. */
export const APP_NAME = ${JSON.stringify(identity.title)};

/** The app's tile letter. The tile is \`${identity.tile}.\`: this letter and the red full stop. */
export const APP_TILE = ${JSON.stringify(identity.tile)};

/** The family of apps this one belongs to, shown under the app name. Empty to hide the line. */
export const APP_FAMILY = ${JSON.stringify(family)};
${afterFamily}`;
}

/** `service.yaml`: the kit's identity record with this app's identity. */
export function serviceYaml(identity: AppIdentity, kitServiceYaml: string): string {
  const kitBrand = kitBrandOf(kitServiceYaml);
  const document = parseDocument(kitServiceYaml, { uniqueKeys: true });
  document.set("id", identity.name);
  document.set("app", identity.app);
  document.set("kind", identity.kind);
  document.set("repository", identity.repository);
  document.set("lifecycle", "incubating");
  if (identity.kind === "web") {
    document.set("brand", {
      name: identity.title,
      tile: identity.tile,
      ...(kitBrand.family ? { family: kitBrand.family } : {}),
      ...kitBrand.rest,
    });
  } else {
    document.delete("brand");
    document.set("hub", { tools: false, directory: false, health: true, mcp: false });
  }
  // The Alchemy stack declares the Worker; no other file does.
  document.setIn(["cloudflare", "configPath"], "alchemy.run.ts");
  document.setIn(["cloudflare", "deploymentOwner"], "alchemy");
  const header =
    "# The app's identity record (docs/baseline.md). `id` is the Alchemy stack and state id: it never\n# changes after the first deploy. `app` is the app's short id.\n";
  return header + document.toString().replace(/^(?:#[^\n]*\n)+/, "");
}

/**
 * `vp run dev` in a generated app: `alchemy dev` on a local stage, with the stack's local state under
 * `.alchemy/` and local emulation of every binding. It is the kit's tooling/kit/dev.mjs without the
 * kit's other scripts: the child gets no Cloudflare, Alchemy or kit variables and an empty `.env`, so
 * it works on a fresh copy with no account and cannot reach one.
 */
const DEV_SCRIPT = `// \`vp run dev\`: the app on a local URL, with local emulation of D1 and every other binding.
//
// It starts \`alchemy dev\` on the local stage. The stack (alchemy.run.ts) keeps Alchemy's state under
// .alchemy/ whenever ALCHEMY_DEV is set, which \`alchemy dev\` sets itself. The child gets no Cloudflare,
// Alchemy or kit variables and an empty .env file, so it never reads or creates anything in an account.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL(".", import.meta.url));
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(?:CLOUDFLARE_|ALCHEMY_|KIT_)/.test(name)),
);

const result = spawnSync(
  "vp",
  ["exec", "alchemy", "dev", "--stage", "local", "--env-file", "/dev/null"],
  { cwd: folder, env: { ...environment, CI: "true" }, stdio: "inherit" },
);
process.exit(result.status ?? 1);
`;

const SCRIPTS_WEB = {
  dev: "node dev.mjs",
  test: "vp test run",
  typecheck: "tsc --noEmit -p tsconfig.json && tsc --noEmit -p worker/tsconfig.json",
  build: "vite build",
  "preview:verify": 'preview-verify --app-dir . --url "$PREVIEW_URL"',
  deploy: "vp run infra:deploy",
  "infra:plan": "vp exec alchemy plan --stage prod",
  "infra:deploy": "vp exec alchemy deploy --stage prod",
} as const;

const SCRIPTS_SERVICE = {
  dev: "node dev.mjs",
  test: "vp test run",
  typecheck: "tsc --noEmit -p worker/tsconfig.json",
  build: 'echo "Alchemy builds the Worker when it plans or deploys: nothing to build here."',
  deploy: "vp run infra:deploy",
  "infra:plan": "vp exec alchemy plan --stage prod",
  "infra:deploy": "vp exec alchemy deploy --stage prod",
} as const;

/** The Alchemy and YAML tooling a web app's stack needs, beside what the template app declares. */
const STACK_DEV_DEPENDENCIES = {
  "@alchemy.run/cloudflare": "catalog:",
  "@effect/platform-node": "catalog:",
  alchemy: "catalog:",
  effect: "catalog:",
  yaml: "catalog:",
} as const;

function sortedRecord(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

function packageJson(identity: AppIdentity, templatePackage: string): string {
  const template = JSON.parse(templatePackage) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const web = identity.kind === "web";
  const pkg = {
    name: `@secretcity/${identity.name}`,
    version: "0.0.0",
    private: true,
    description: identity.description,
    type: "module",
    scripts: web ? SCRIPTS_WEB : SCRIPTS_SERVICE,
    dependencies: web
      ? template.dependencies
      : sortedRecord({ "@secretcity/app-worker": "workspace:*" }),
    devDependencies: web
      ? sortedRecord({ ...template.devDependencies, ...STACK_DEV_DEPENDENCIES })
      : sortedRecord({
          "@alchemy.run/cloudflare": "catalog:",
          "@cloudflare/workers-types": "catalog:",
          "@types/node": "catalog:",
          alchemy: "catalog:",
          effect: "catalog:",
          typescript: "catalog:",
          "vite-plus": "catalog:",
          yaml: "catalog:",
        }),
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/**
 * Where the Worker's sources sit relative to the stack file. In the kit the stack is at the root and
 * the app in apps/web; a generated app keeps both in its own folder, so a path that climbs three
 * folders in the template climbs one here.
 */
function stackPathsOfApp(source: string, where: string): string {
  return replaceExpected(source, "../../../", "../", where);
}

/** The Worker's TypeScript project: the stack file and infra/app.ts sit one folder up, not three. */
function webWorkerTsconfig(source: string): string {
  const adapted = stackPathsOfApp(source, "worker/tsconfig.json");
  // The kit's tooling folder is not part of a generated app.
  return replaceExpected(
    adapted,
    /,\n\s*"\.\.\/tooling\/kit\/\*\.d\.mts"/,
    "",
    "worker/tsconfig.json",
  );
}

/** The app's own rules for agents, written for the folder the generator created. */
function agentsMarkdown(identity: AppIdentity): string {
  const web = identity.kind === "web";
  return `# ${identity.title}

${identity.description}

A ${web ? "web app" : "headless service"} at \`apps/${identity.name}\`, generated by \`vp create app\` from the secretcity baseline. Stack id \`${identity.name}\`, app id \`${identity.app}\`. The rules it keeps are \`BL-*\` in the baseline kit's \`docs/baseline.md\`; \`vp run baseline:check\` verifies them.

## Work here

- Scripts: \`vp -C apps/${identity.name} run <script>\`. \`dev\` runs \`alchemy dev\` with local state and no account.
- The Worker is declared in \`alchemy.run.ts\` (the Alchemy stack), and its \`Env\` type comes from it: there is no generated type file. ${web ? "Your own resources and bindings go in \`infra/app.ts\`." : "Add bindings to the Worker's \`env\` there."}
${
  web
    ? `- Pages are file routes in \`src/routes\` (TanStack Router; \`routeTree.gen.ts\` is generated, commit it). A route declares its title in \`staticData.page\`; the shell reads it. Add a page with the \`add-page\` skill.
- The Worker is \`worker/entry.ts\` (routes), exported from \`worker/index.ts\`.
- Migrations: \`migrations/\` holds the baseline's numbered files (never edit or renumber one); your own take the next free number below 9000.`
    : `- The Worker is \`worker/entry.ts\` (routes), exported from \`worker/index.ts\`. Every request authenticates with Access; machine clients use Access service tokens.`
}

## Never

- Never rename live identifiers once deployed: the Worker \`name\`, the stack id, D1/R2/KV/Queue names, routes, Access application names, applied migrations.
- Never edit the vendored baseline packages (\`packages/ui\`, \`app-worker\`, \`baseline-check\`, \`preview-verify\`); report a defect instead.
- Never deploy, apply infra or migrations, or set secrets: those are operator actions.

## Operator steps before the first deploy

${
  web
    ? `1. Fill in \`service.yaml\` \`access\` (the Zero Trust team domain and who may sign in). In production the stack declares the Access application from it, so the Worker never exists without one.
2. Run \`vp -C apps/${identity.name} run infra:plan\` and read it. A person runs \`infra:deploy\`.`
    : `1. Declare the Access application for the service's hostname, then bind its AUD as \`ACCESS_AUD\` in the Worker's \`env\` in \`alchemy.run.ts\`.
2. Run \`vp -C apps/${identity.name} run infra:plan\` and read it. A person runs \`infra:deploy\`.`
}

Done: \`vp run ready\` passes from the repo root.
`;
}

/** Follow-ups the person or agent does by hand, printed when the generator finishes. */
export function followUps(identity: AppIdentity): readonly string[] {
  const folder = `apps/${identity.name}`;
  const web = identity.kind === "web";
  const buildsEntry = JSON.stringify(
    {
      worker: identity.name,
      app: folder,
      pathIncludes: [
        `${folder}/*`,
        "packages/app-worker/*",
        ...(web ? ["packages/ui/*"] : []),
        "package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        ".node-version",
        "tsconfig.base.json",
        "vite.config.ts",
        "baseline.lock.json",
      ],
      pathExcludes: ["*.md", "*.test.ts", "*.test.tsx"],
      previews: true,
    },
    null,
    2,
  );
  return [
    `Run \`vp install\`, then \`vp run ready\`: the new app passes it untouched.`,
    `If your repository declares its Workers Builds triggers in infra/builds/workers.json, add this entry to its "workers" list:\n${buildsEntry}`,
    ...(web
      ? [
          `Regenerate the tile for "${identity.tile}": the public assets and \`src/brand.ts\` carry the kit's tile until your repository's brand generator runs for ${folder}.`,
          `Fill in ${folder}/service.yaml access (team domain and who may sign in). The production stack in ${folder}/alchemy.run.ts declares the Access application from it (sign-in by One-time PIN, or through the login method access.loginMethod names), and the Worker binds its audience.`,
          `Your own resources and bindings go in ${folder}/infra/app.ts; the kit never overwrites it.`,
        ]
      : [
          `Declare the Access application for the service and bind its AUD as ACCESS_AUD in the Worker's env in ${folder}/alchemy.run.ts.`,
        ]),
    `Optional root scripts for package.json: "${identity.name}:dev": "vp -C ${folder} run dev", "${identity.name}:infra-plan": "vp -C ${folder} run infra:plan".`,
  ];
}

/**
 * Builds every file of the new app from the template and the identity. Pure: the same template and
 * options give the same files, so tests compare the result with the template app.
 */
export function buildApp(
  identity: AppIdentity,
  template: TemplateFiles,
  service: TemplateFiles = new Map(),
): BuiltApp {
  const text = new Map<string, string>();
  const binary = new Map<string, Uint8Array>();
  const kitServiceYaml = textOf(template, SERVICE_YAML_TEMPLATE);

  text.set("service.yaml", serviceYaml(identity, kitServiceYaml));
  text.set("AGENTS.md", agentsMarkdown(identity));

  if (identity.kind === "service") {
    text.set("package.json", packageJson(identity, textOf(template, "package.json")));
    text.set(".gitignore", `node_modules\ndist\n${GITIGNORE_BASELINE_STATE}`);
    text.set("dev.mjs", DEV_SCRIPT);
    for (const [path, bytes] of service) text.set(path, decoder.decode(bytes));
    return { text, binary };
  }

  for (const [path, bytes] of template) {
    if (path === SERVICE_YAML_TEMPLATE) continue;
    if (BINARY_FILE.test(path)) {
      binary.set(path, bytes);
      continue;
    }
    text.set(path, decoder.decode(bytes));
  }

  text.set("package.json", packageJson(identity, textOf(template, "package.json")));
  text.set(".gitignore", textOf(template, ".gitignore") + GITIGNORE_BASELINE_STATE);
  const kitBrand = kitBrandOf(textOf(template, SERVICE_YAML_TEMPLATE));
  const kitIds = kitIdsOf(textOf(template, SERVICE_YAML_TEMPLATE));
  text.set(
    "src/brand.ts",
    brandModule(identity, textOf(template, "src/brand.ts"), kitBrand.family),
  );
  // The frame settings carry the app's id; the dock origin and the asset register address start empty.
  text.set(
    "src/frame-settings.ts",
    replaceExpected(
      textOf(template, "src/frame-settings.ts"),
      `appId: "${kitIds.app}"`,
      `appId: "${identity.app}"`,
      "src/frame-settings.ts",
    ),
  );
  text.set("dev.mjs", DEV_SCRIPT);
  text.set(
    "worker/types.ts",
    stackPathsOfApp(textOf(template, "worker/types.ts"), "worker/types.ts"),
  );
  text.set("worker/tsconfig.json", webWorkerTsconfig(textOf(template, "worker/tsconfig.json")));
  text.set(
    "index.html",
    replaceExpected(
      replaceExpected(
        textOf(template, "index.html"),
        /<title>.*<\/title>/,
        `<title>${escapeHtml(identity.title)}</title>`,
        "index.html",
      ),
      /(<meta\s+name="description"\s+content=")[^"]*(")/,
      `$1${escapeHtml(identity.description)}$2`,
      "index.html",
    ),
  );
  text.set(
    "public/site.webmanifest",
    replaceExpected(
      textOf(template, "public/site.webmanifest"),
      kitBrand.name,
      identity.title,
      "public/site.webmanifest",
    ),
  );
  text.set(
    "worker/entry.test.ts",
    replaceExpected(
      textOf(template, "worker/entry.test.ts"),
      `${kitIds.id}.example`,
      `${identity.name}.example`,
      "worker/entry.test.ts",
    ),
  );

  return { text, binary };
}
