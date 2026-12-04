// Gives a fresh copy of the kit its own identity, in one step, before anything is deployed.
//   vp run kit:init -- --id chores --repository you/chores --name Chores --tile c [--app chores] [--family "you.dev"] [--theme secretcity] [--forge github|gitlab]
//
// Rewrites service.yaml (schema 3), package.json, the page title and description in index.html, then regenerates the tokens of the theme (`--theme`, or the one service.yaml already names) and
// the brand tile. Run it once, then `vp run ready`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { detectKitMode, parseKitApp } from "@secretcity/baseline-check/upgradability";
import { parse as parseYaml } from "yaml";
import { defaultKitApp, kitAppText, kitSource } from "./kit-app.mjs";
import { readSnapshot } from "./kit-files.mjs";
import { KIT_ONLY_SCRIPTS, withoutKitOnlyWorkspaceLine } from "./kit-only.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const write = (path, contents) => writeFileSync(new URL(path, root), contents);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const APP_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/;
// GitLab nests projects in groups: group/subgroup/project.
const GITLAB_REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9_.-]+)+$/;

/** Validates the options and returns the new identity. */
export function parseIdentity(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      id: { type: "string" },
      app: { type: "string" },
      repository: { type: "string" },
      name: { type: "string" },
      tile: { type: "string" },
      family: { type: "string" },
      theme: { type: "string" },
      forge: { type: "string" },
      description: { type: "string" },
    },
    strict: true,
  });
  const problems = [];
  if (!values.id || !SLUG.test(values.id))
    problems.push("--id must be a lowercase slug, e.g. chores");
  if (values.app !== undefined && !APP_ID.test(values.app)) {
    problems.push("--app must be a lowercase kebab-case app id, e.g. chores");
  }
  if (values.forge !== undefined && !["github", "gitlab"].includes(values.forge)) {
    problems.push("--forge must be github or gitlab");
  }
  const gitlab = values.forge === "gitlab";
  if (!values.repository || !(gitlab ? GITLAB_REPOSITORY : REPOSITORY).test(values.repository)) {
    problems.push(
      gitlab
        ? "--repository must be a GitLab group/project path"
        : "--repository must be a GitHub owner/repository coordinate",
    );
  }
  if (!values.name?.trim()) problems.push("--name must be the app's display name");
  if (!values.tile || !/^[a-z]$/.test(values.tile))
    problems.push("--tile must be one lowercase letter");
  if (values.theme !== undefined && !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(values.theme)) {
    problems.push("--theme must be a theme folder name under packages/ui/themes, e.g. secretcity");
  }
  if (problems.length > 0) throw new Error(`kit:init: ${problems.join("; ")}.`);
  return {
    id: values.id,
    // the app id; differs from the stack id only where a live stack predates the naming rules.
    app: values.app ?? values.id,
    repository: values.repository,
    name: values.name.trim(),
    tile: values.tile,
    family: values.family?.trim() ?? "",
    theme: values.theme,
    forge: values.forge,
    description:
      values.description?.trim() ?? `${values.name.trim()}, built on Cloudflare Workers.`,
  };
}

const yamlString = (value) => JSON.stringify(value);

/** Root scripts that belong to the kit and not to an app made from it. */
/** Returns every rewritten file as [path, contents]. Pure, so tests can check it. */
export function rewriteFiles(identity, files) {
  const previousId = /^id: (.+)$/m.exec(files["service.yaml"])?.[1]?.trim();
  if (!previousId) throw new Error("kit:init: service.yaml has no id.");

  const brandLines = [`  name: ${yamlString(identity.name)}`, `  tile: ${identity.tile}`];
  if (identity.family) brandLines.push(`  family: ${yamlString(identity.family)}`);
  // Keep the theme a copy of the kit already names (a kit with its own default theme) unless asked,
  // and every other brand key it sets (such as `credit`), with its nested lines.
  const brandBlock = /^brand:\n((?: {2}.+\n)+)/m.exec(files["service.yaml"])?.[1] ?? "";
  const theme = identity.theme ?? /^ {2}theme: (.+)$/m.exec(brandBlock)?.[1]?.trim();
  if (theme) brandLines.push(`  theme: ${theme}`);
  const rewritten = new Set(["name", "tile", "family", "theme"]);
  let keep = false;
  for (const line of brandBlock.split("\n").filter(Boolean)) {
    const key = /^ {2}([A-Za-z]+):/.exec(line)?.[1];
    if (key) keep = !rewritten.has(key);
    if (keep) brandLines.push(line);
  }
  const service = files["service.yaml"]
    .replace(/^id: .+$/m, `id: ${identity.id}`)
    .replace(/^app: .+$/m, `app: ${identity.app}`)
    .replace(/^repository: .+$/m, `repository: ${identity.repository}`)
    .replace(/^lifecycle: .+$/m, "lifecycle: incubating")
    .replace(/^brand:\n(?: {2}.+\n)+/m, `brand:\n${brandLines.join("\n")}\n`);
  // The code host: github is the default and is written only when the copy already names a forge.
  const forgedService = identity.forge
    ? /^forge: .+$/m.test(service)
      ? service.replace(/^forge: .+$/m, `forge: ${identity.forge}`)
      : service.replace(/^(repository: .+\n)/m, `$1forge: ${identity.forge}\n`)
    : service;

  const pkg = JSON.parse(files["package.json"]);
  pkg.name = identity.id;
  pkg.version = "0.0.0";
  // The eval suite is the kit's (copier.yml leaves `evals/` out of a copy); its commands and its
  // workspace entry go with it, so `vp run evals` does not point at a folder the app does not have.
  // The upgrade check accepts exactly this absence (kit-only.mjs).
  for (const script of KIT_ONLY_SCRIPTS) delete pkg.scripts?.[script];

  // The Worker and database names come from service.yaml `id` when alchemy.run.ts runs, so there is
  // no stack file to rewrite: the new id in service.yaml is the rename.
  const html = files["apps/web/index.html"]
    .replace(/<title>.*<\/title>/, `<title>${escapeHtml(identity.name)}</title>`)
    .replace(
      /(<meta\s+name="description"\s+content=")[^"]*(")/,
      `$1${escapeHtml(identity.description)}$2`,
    );

  const workspace =
    files["pnpm-workspace.yaml"] && withoutKitOnlyWorkspaceLine(files["pnpm-workspace.yaml"]);

  return [
    ["service.yaml", forgedService],
    ["package.json", `${JSON.stringify(pkg, null, 2)}\n`],
    ...(workspace === undefined ? [] : [["pnpm-workspace.yaml", workspace]]),
    ["apps/web/index.html", html],
  ];
}

function escapeHtml(value) {
  return value.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

/**
 * Writes `kit-app.json` (what the app owns) and `AGENTS.app.md` (the app's own rules for agents) when
 * they are missing. Both are the app's files, so the upgradability check never compares them. A kit
 * that is not a copy (no `.copier-answers.yml`) and an overlay get neither.
 */
function writeUpgradeFiles(mode, identity) {
  if (mode !== "app" && mode !== "app-missing-manifest") {
    console.log(
      `kit:init: this folder is not a copy made by Copier, so no kit-app.json was written. If it is the kit, run vp run kit:files to bring the snapshot up to date.`,
    );
    return;
  }
  if (mode === "app") {
    console.log("kit:init: kit-app.json already exists; left as it is.");
  } else {
    const snapshot = readSnapshot(fileURLToPath(root));
    if (!snapshot.ok) {
      console.error(
        `kit:init: tooling/kit/kit-files.json is missing or unreadable (${snapshot.why}), so kit-app.json was not written. Take the kit release again with copier.`,
      );
      process.exit(1);
    }
    const answersText = existsSync(fileURLToPath(new URL(".copier-answers.yml", root)))
      ? read(".copier-answers.yml")
      : "";
    let answers;
    try {
      answers = parseYaml(answersText) ?? undefined;
    } catch {
      answers = undefined;
    }
    const source = kitSource({ answers, snapshot: snapshot.snapshot });
    if (source.note) console.log(`kit:init: ${source.note}.`);
    write("kit-app.json", kitAppText(defaultKitApp(source)));
    console.log(`kit:init: wrote kit-app.json (the kit release is ${source.tag}).`);
  }
  if (!existsSync(fileURLToPath(new URL("AGENTS.app.md", root)))) {
    write(
      "AGENTS.app.md",
      `# ${identity.name}: rules for agents\n\nThis app's own rules for agents. They add to AGENTS.md and never weaken it.\n`,
    );
    console.log("kit:init: wrote AGENTS.app.md.");
  }
}

function run() {
  // `vp run kit:init -- --id …` passes the `--` separator through; drop it.
  const argv = process.argv.slice(2);
  const identity = parseIdentity(argv[0] === "--" ? argv.slice(1) : argv);
  const mode = detectKitMode((path) => existsSync(fileURLToPath(new URL(path, root))));
  if (mode === "app") {
    const existing = parseKitApp(read("kit-app.json"));
    if (existing.ok && existing.value.upstream === "standalone") {
      console.error(
        "kit:init: refused. This app is standalone; kit:init sets up a copy that takes kit releases.",
      );
      process.exit(1);
    }
  }
  const paths = ["service.yaml", "package.json", "pnpm-workspace.yaml", "apps/web/index.html"];
  const files = Object.fromEntries(paths.map((path) => [path, read(path)]));
  for (const [path, contents] of rewriteFiles(identity, files)) write(path, contents);
  // Lay the rewritten files out the way `vp check` expects.
  execFileSync("vp", ["fmt", ...paths], { cwd: fileURLToPath(root), stdio: "inherit" });
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("tooling/design-system/generate-tokens.mjs", root))],
    { stdio: "inherit" },
  );
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("tooling/brand/generate-brand.mjs", root))],
    {
      stdio: "inherit",
    },
  );
  // The frame settings carry the app's id: regenerate them from the rewritten service.yaml.
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("tooling/kit/sync-frame-settings.mjs", root))],
    {
      stdio: "inherit",
    },
  );
  // create-app keeps a copy of apps/web as its template: refresh it from the rewritten app.
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("tooling/kit/sync-create-app-template.mjs", root))],
    { stdio: "inherit" },
  );
  writeUpgradeFiles(mode, identity);
  console.log(
    `Initialised ${identity.name} (${identity.id}). Next: vp run ready, then docs/first-deploy.md.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
