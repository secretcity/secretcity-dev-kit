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
  document.setIn(["cloudflare", "configPath"], "cloudflare.config.ts");
  const header =
    "# The app's identity record (docs/baseline.md). `id` is the Alchemy stack and state id: it never\n# changes after the first deploy. `app` is the app's short id.\n";
  return header + document.toString().replace(/^(?:#[^\n]*\n)+/, "");
}

const SCRIPTS_WEB = {
  dev: "vp run d1:migrate:local && cf dev",
  test: "vp test run",
  typegen: "cf workers types --include-runtime",
  typecheck: "tsc --noEmit -p tsconfig.json && tsc --noEmit -p worker/tsconfig.json",
  build: "vp run typegen && cf build",
  deploy: "cf deploy",
  "preview:deploy": "cf previews deploy",
  "d1:migrate:local": "node migrate-local-d1.mjs",
  "infra:plan": "vp exec alchemy plan --stage prod",
  "infra:deploy": "vp exec alchemy deploy --stage prod",
} as const;

const SCRIPTS_SERVICE = {
  dev: "cf dev",
  test: "vp test run",
  typegen: "cf workers types --include-runtime",
  typecheck: "vp run typegen && tsc --noEmit -p worker/tsconfig.json",
  build: "vp run typegen && cf build",
  deploy: "cf deploy",
  "preview:deploy": "cf previews deploy",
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
    scripts: Record<string, string>;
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
    // The template's `preview:verify` names the pages of the site map the app copies.
    scripts: web
      ? { ...SCRIPTS_WEB, "preview:verify": template.scripts["preview:verify"] }
      : SCRIPTS_SERVICE,
    dependencies: web
      ? template.dependencies
      : sortedRecord({ "@secretcity/app-worker": "workspace:*" }),
    devDependencies: web
      ? sortedRecord({ ...template.devDependencies, ...STACK_DEV_DEPENDENCIES })
      : sortedRecord({
          "@types/node": "catalog:",
          cf: "catalog:",
          typescript: "catalog:",
          "vite-plus": "catalog:",
        }),
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** How the kit's config finds service.yaml (two folders up); built so the portability check reads it as data. */
const KIT_SERVICE_YAML_URL = `new URL("${["..", "..", "service.yaml"].join("/")}", import.meta.url)`;
/** The generated service's import of the sign-in settings, kept off the start of a source line. */
const SIGN_IN_IMPORT =
  'import { readSignInSettings } from "@secretcity/app-worker/sign-in-settings";';

/** The Worker configuration of the template app, renamed. */
function webWorkerConfig(identity: AppIdentity, source: string, kitId: string): string {
  let config = replaceExpected(source, kitId, identity.name, "cloudflare.config.ts");
  // In a generated app service.yaml sits beside cloudflare.config.ts.
  config = replaceExpected(
    config,
    KIT_SERVICE_YAML_URL,
    'new URL("./service.yaml", import.meta.url)',
    "cloudflare.config.ts",
  );
  return replaceExpected(
    config,
    "(docs/first-deploy.md)",
    "(AGENTS.md, operator steps)",
    "cloudflare.config.ts",
  );
}

function serviceWorkerConfig(identity: AppIdentity): string {
  return `import { bindings, defineConfig } from "cf/config";
${SIGN_IN_IMPORT}

/** The Access team: service.yaml \`access.teamDomain\` (BL-502). */
const signIn = readSignInSettings(new URL("./service.yaml", import.meta.url));

/**
 * Worker configuration for the production mode (\`cf build\`, \`cf deploy\`, \`cf dev\`) and the Preview
 * mode (\`cf previews deploy\` evaluates this function with \`ctx.isPreview\` set). Secrets never appear
 * here. Add the Worker's own resources beside \`env\`; give the Preview mode
 * its own (baseline BL-704).
 */
export default defineConfig((ctx) => ({
  worker: {
    name: "${identity.name}",
    compatibilityDate: "2026-10-01",
    entrypoint: "worker/index.ts",
    workersDev: true,
    previewUrls: true,
    observability: { enabled: true, traces: { enabled: true } },
    env: {
      APP_ENV: bindings.text(ctx.isPreview ? "preview" : "production"),
      // Your Zero Trust team, from service.yaml (BL-502). Empty: every request is refused with 503.
      ACCESS_TEAM_DOMAIN: bindings.text(signIn.teamDomain),
      // Application Audience (AUD) tag of the Access app that covers this Worker.
      ACCESS_AUD: bindings.text(""),
    },
  },
}));
`;
}

/** The app's own rules for agents, written for the folder the generator created. */
function agentsMarkdown(identity: AppIdentity): string {
  const web = identity.kind === "web";
  return `# ${identity.title}

${identity.description}

A ${web ? "web app" : "headless service"} at \`apps/${identity.name}\`, generated by \`vp create app\` from the secretcity baseline. Stack id \`${identity.name}\`, app id \`${identity.app}\`. The rules it keeps are \`BL-*\` in the baseline kit's \`docs/baseline.md\`; \`vp run baseline:check\` verifies them.

## Work here

- Scripts: \`vp -C apps/${identity.name} run <script>\`. \`typegen\` writes the Worker types into \`.cloudflare/types\` (gitignored) and must run before \`typecheck\` and \`build\`; the root \`ready\` runs it.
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
    ? `1. Run \`vp -C apps/${identity.name} run infra:plan\`, then \`infra:deploy\`, and replace the placeholder D1 ids in \`cloudflare.config.ts\` (the \`00000000-…\` values) with the ids the stack outputs. Until then \`baseline-check\` warns (BL-603).
2. Declare the Access application for the app's hostname with \`declareAccessApps\` in \`alchemy.run.ts\`, then put its AUD in \`ACCESS_AUD\`.`
    : `1. Declare the Access application for the service's hostname, then put its AUD in \`ACCESS_AUD\` in \`cloudflare.config.ts\`.`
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
          `D1 ids in ${folder}/apps/web/deployment.json are placeholders (00000000-…) until the first \`vp run deploy\`, which writes the real ids (BL-603 warns until then).`,
          `The Access application (sign-in by One-time PIN, or through the login method service.yaml access.loginMethod names, for its access lists) is declared in ${folder}/alchemy.run.ts; the first \`vp run deploy\` creates it and writes its AUD to deployment.json.`,
        ]
      : [
          `Declare the Access application for the service in the account stack and put its AUD in ACCESS_AUD in ${folder}/cloudflare.config.ts.`,
        ]),
    `Optional root scripts for package.json: "${identity.name}:dev": "vp -C ${folder} run dev", "${identity.name}:deploy": "vp -C ${folder} run deploy", "${identity.name}:infra-plan": "vp -C ${folder} run infra:plan".`,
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
    text.set("cloudflare.config.ts", serviceWorkerConfig(identity));
    for (const [path, bytes] of service) text.set(path, decoder.decode(bytes));
    text.set("worker/vite-env.d.ts", textOf(template, "worker/vite-env.d.ts"));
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
  text.set(
    "cloudflare.config.ts",
    webWorkerConfig(identity, textOf(template, "cloudflare.config.ts"), kitIds.id),
  );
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
