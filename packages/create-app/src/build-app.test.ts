import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { buildApp } from "./build-app.ts";
import { optionsShape, resolveIdentity } from "./options.ts";
import { readServiceTemplateFiles, readTemplateFiles } from "./template-files.ts";
import { parseDocument } from "yaml";
import { z } from "zod";

const identity = (input: Record<string, unknown>) =>
  resolveIdentity(z.object(optionsShape).parse(input));

const choresWeb = identity({ name: "chores", tile: "c", description: "Shared chores" });

describe("options", () => {
  test("defaults the app id, display name, kind and repository", () => {
    expect(choresWeb).toEqual({
      name: "chores",
      app: "chores",
      tile: "c",
      kind: "web",
      description: "Shared chores",
      title: "Chores",
      repository: "secretcity/secretcity-dev-kit",
    });
    expect(identity({ name: "my-chores", tile: "m", description: "x" }).title).toBe("My chores");
  });

  test("rejects a name, tile or kind that is not valid", () => {
    const parse = (input: Record<string, unknown>) => z.object(optionsShape).safeParse(input);
    expect(parse({ name: "Chores", tile: "c", description: "x" }).success).toBe(false);
    expect(parse({ name: "chores", tile: "cc", description: "x" }).success).toBe(false);
    expect(parse({ name: "chores", tile: "c", description: "x", kind: "cron" }).success).toBe(
      false,
    );
    expect(parse({ name: "chores", tile: "c", description: "x", app: "9lives" }).success).toBe(
      false,
    );
  });
});

describe("a generated web app", () => {
  const built = buildApp(choresWeb, readTemplateFiles());

  test("carries the new identity and no trace of the kit's", () => {
    const service = built.text.get("service.yaml") ?? "";
    expect(service).toContain("schemaVersion: 3");
    expect(service).toContain("id: chores");
    expect(service).toContain("app: chores");
    expect(service).toContain("configPath: cloudflare.config.ts");
    const config = built.text.get("cloudflare.config.ts") ?? "";
    expect(config).toContain('name: "chores"');
    expect(config).toContain('name: "chores-users-production"');
    expect(config).not.toContain("secretcity-dev-kit");
    expect(built.text.get("src/brand.ts")).toContain('APP_NAME = "Chores"');
    expect(built.text.get("index.html")).toContain("<title>Chores</title>");
    expect(JSON.parse(built.text.get("package.json") ?? "{}")).toMatchObject({
      name: "@secretcity/chores",
    });
  });

  test("depends only on the workspace and the catalog", () => {
    const pkg = JSON.parse(built.text.get("package.json") ?? "{}") as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const specs = [...Object.values(pkg.dependencies), ...Object.values(pkg.devDependencies)];
    expect(specs.every((spec) => spec === "catalog:" || spec === "workspace:*")).toBe(true);
    expect(pkg.dependencies["@tanstack/react-router"]).toBe("catalog:");
    expect(pkg.devDependencies["@tanstack/router-plugin"]).toBe("catalog:");
  });

  test("ships the TanStack Router shell, the Worker and the migrations", () => {
    for (const path of [
      "vite.config.ts",
      "src/router.tsx",
      "src/routes/__root.tsx",
      "src/routeTree.gen.ts",
      "worker/index.ts",
      "alchemy.run.ts",
      "migrations/0001_users_and_app_settings.sql",
      "migrations/9003_baseline_assistant_panel.sql",
      "AGENTS.md",
    ]) {
      expect(built.text.has(path), path).toBe(true);
    }
    expect(built.text.get("vite.config.ts")).toContain("tanstackRouter(");
    expect([...built.binary.keys()]).toContain("public/fonts/Inter-Variable.woff2");
  });

  test("keeps the baseline version of the template's identity record", () => {
    const kit = new TextDecoder().decode(readTemplateFiles().get("service.yaml.tmpl"));
    const version = /baseline:\n {2}version: (\S+)/.exec(kit)?.[1];
    expect(built.text.get("service.yaml")).toContain(`version: ${version}`);
  });
});

describe("a generated service", () => {
  const built = buildApp(
    identity({ name: "ingest-gate", kind: "service", tile: "i", description: "Takes events in." }),
    readTemplateFiles(),
    readServiceTemplateFiles(),
  );

  test("is a headless Worker: no UI, no D1", () => {
    expect([...built.text.keys()].some((path) => path.startsWith("src/"))).toBe(false);
    expect(built.binary.size).toBe(0);
    expect(built.text.get("service.yaml")).toContain("kind: service");
    expect(built.text.get("service.yaml")).not.toContain("brand:");
    expect(built.text.get("worker/index.ts")).toContain("entry.ts");
    expect(built.text.get("worker/entry.ts")).toContain("authenticateAccessRequest");
    expect(built.text.get("cloudflare.config.ts")).not.toContain("bindings.d1");
  });
});

// The kit's own template app is the source of the generated app, so generating with the kit's
// identity must give back the app, except for the lines that differ between the kit repository and
// a monorepo. Skipped where apps/web is not present (a monorepo that vendors this package).
const templateApp = resolve(process.cwd(), "../../apps/web");
describe.skipIf(!existsSync(templateApp))("the generator and the template app cannot drift", () => {
  // The template's own identity, as the kit's service.yaml (or a copy's) and index.html give it.
  const kitManifest = parseDocument(
    readFileSync(join(templateApp, "../../service.yaml"), "utf8"),
  ).toJS() as { id: string; app: string; brand: { name: string; tile: string } };
  const kitDescription =
    /<meta\s+name="description"\s+content="([^"]*)"/.exec(
      readFileSync(join(templateApp, "index.html"), "utf8"),
    )?.[1] ?? "";
  const kit = identity({
    name: kitManifest.id,
    app: kitManifest.app,
    tile: kitManifest.brand.tile,
    title: kitManifest.brand.name,
    description: kitDescription,
  });
  const built = buildApp(kit, readTemplateFiles());

  /** Files that legitimately differ between apps/web and an app in a monorepo, and why. */
  const monorepoAdaptations: Readonly<Record<string, string>> = {
    "package.json": "scripts and stack tooling for a monorepo app",
    ".gitignore": "adds the baseline's local state and secret entries (BL-705)",
    "cloudflare.config.ts": "points at AGENTS.md instead of the kit's docs/first-deploy.md",
  };

  function appFiles(folder: string, prefix = ""): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(join(folder, prefix), { withFileTypes: true })) {
      if (["node_modules", ".cloudflare", ".wrangler", "dist"].includes(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) found.push(...appFiles(folder, relative));
      else found.push(relative);
    }
    return found.sort();
  }

  test("writes every file of apps/web", () => {
    const generated = [...built.text.keys(), ...built.binary.keys()];
    for (const file of appFiles(templateApp)) expect(generated, file).toContain(file);
  });

  test("writes each file of apps/web unchanged except the documented adaptations", () => {
    for (const file of appFiles(templateApp)) {
      if (file in monorepoAdaptations) continue;
      const generated = built.text.get(file) ?? built.binary.get(file);
      expect(generated, file).toBeDefined();
      const bytes =
        typeof generated === "string" ? Buffer.from(generated) : Buffer.from(generated ?? []);
      expect(
        bytes.equals(readFileSync(join(templateApp, file))),
        `${file} differs from apps/web`,
      ).toBe(true);
    }
  });

  test("changes cloudflare.config.ts only where it names the kit's docs and service.yaml", () => {
    const original = readFileSync(join(templateApp, "cloudflare.config.ts"), "utf8");
    const generated = built.text.get("cloudflare.config.ts") ?? "";
    expect(
      generated
        .replaceAll("(AGENTS.md, operator steps)", "(docs/first-deploy.md)")
        .replace('new URL("./service.yaml"', 'new URL("../../service.yaml"'),
    ).toBe(original);
  });
});
