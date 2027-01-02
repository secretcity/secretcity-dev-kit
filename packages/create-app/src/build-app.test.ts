import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { buildApp } from "./build-app.ts";
import { optionsShape, resolveIdentity } from "./options.ts";
import {
  isLocalTemplateEntry,
  readServiceTemplateFiles,
  readTemplateFiles,
} from "./template-files.ts";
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

describe("copying template files", () => {
  test.each(["web", "service"] as const)(
    "preserves %s assets independent of their extension",
    (kind) => {
      const binaries = new Map([
        ["data/badge.PNG", Uint8Array.of(1, 2)],
        ["data/worker.wasm", Uint8Array.of(0, 97, 115, 109)],
        ["data/cover.jpg", Uint8Array.of(255, 216, 255)],
        ["data/opaque", Uint8Array.of(65, 0, 66)],
        ["data/unknown", Uint8Array.of(195, 40)],
      ]);
      const files = new Map(binaries);
      const note = "\uFEFFcafé\r\n";
      files.set("data/note.txt", new TextEncoder().encode(note));
      const web = new Map(readTemplateFiles());
      const generated =
        kind === "web"
          ? buildApp(choresWeb, new Map([...web, ...files]))
          : buildApp({ ...choresWeb, kind }, web, files);
      for (const [path, bytes] of binaries) {
        expect(generated.binary.get(path), path).toEqual(bytes);
        expect(generated.text.has(path), path).toBe(false);
      }
      expect(generated.text.get("data/note.txt")).toBe(note);
      expect(generated.binary.has("data/note.txt")).toBe(false);
    },
  );

  test("refuses damaged text that the generator must rewrite", () => {
    const files = new Map(readTemplateFiles());
    files.set("index.html", Uint8Array.of(255));
    expect(() => buildApp(choresWeb, files)).toThrow(/index\.html.*UTF-8/);
  });
});

describe("a generated web app", () => {
  const built = buildApp(choresWeb, readTemplateFiles());

  test("keeps literal titles and descriptions in HTML and JSON without changing other fields", () => {
    const files = new Map(readTemplateFiles());
    const template = JSON.parse(new TextDecoder().decode(files.get("public/site.webmanifest")));
    // The copied app's old name may also appear outside the two display fields.
    template.description = template.name;
    files.set("public/site.webmanifest", new TextEncoder().encode(JSON.stringify(template)));
    const title = 'Desk "North" \\ $1 $$';
    const description = "A $1 ($2) $$ $& <desk>";
    const generated = buildApp({ ...choresWeb, title, description }, files);
    expect(JSON.parse(generated.text.get("public/site.webmanifest") ?? "{}")).toEqual({
      ...template,
      name: title,
      short_name: title,
    });
    const page = generated.text.get("index.html");
    expect(page).toContain("<title>Desk &#34;North&#34; \\ $1 $$</title>");
    expect(page).toContain('content="A $1 ($2) $$ $&#38; &#60;desk&#62;"');
  });

  test("refuses to silently rename a mismatched manifest", () => {
    const files = new Map(readTemplateFiles());
    const template = JSON.parse(new TextDecoder().decode(files.get("public/site.webmanifest")));
    template.short_name = "Another project";
    files.set("public/site.webmanifest", new TextEncoder().encode(JSON.stringify(template)));
    expect(() => buildApp(choresWeb, files)).toThrow(/public\/site\.webmanifest/);
  });

  test("carries the new identity and no trace of the kit's", () => {
    const service = built.text.get("service.yaml") ?? "";
    expect(service).toContain("schemaVersion: 3");
    expect(service).toContain("id: chores");
    expect(service).toContain("app: chores");
    expect(service).toContain("configPath: alchemy.run.ts");
    expect(service).toContain("deploymentOwner: alchemy");
    const stack = built.text.get("alchemy.run.ts") ?? "";
    expect(stack).toContain("service.yaml");
    expect(stack).not.toContain("secretcity-dev-kit");
    expect(built.text.get("src/brand.ts")).toContain('APP_NAME = "Chores"');
    expect(built.text.get("index.html")).toContain("<title>Chores</title>");
    expect(JSON.parse(built.text.get("package.json") ?? "{}")).toMatchObject({
      name: "@secretcity/chores",
    });
  });

  test("copies Wasm modules byte for byte without decoding text", () => {
    const files = new Map(readTemplateFiles());
    const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 255);
    files.set("worker/app/rules.wasm", bytes);
    const generated = buildApp(choresWeb, files);
    expect(generated.binary.get("worker/app/rules.wasm")).toEqual(bytes);
    expect(generated.text.has("worker/app/rules.wasm")).toBe(false);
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

  test("declares the Worker in the stack and keeps no Wrangler-style files, types or cf", () => {
    const paths = [...built.text.keys()];
    for (const gone of ["cloudflare.config.ts", "deployment.json", "migrate-local-d1.mjs"]) {
      expect(paths, gone).not.toContain(gone);
    }
    const pkg = JSON.parse(built.text.get("package.json") ?? "{}") as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies.cf).toBeUndefined();
    expect(pkg.scripts.dev).toBe("node dev.mjs");
    expect(Object.values(pkg.scripts).join("\n")).not.toMatch(/\bcf\b|typegen|KIT_WORKER_ID/);
    expect(pkg.scripts["infra:plan"]).toBe("vp exec alchemy plan --stage prod");
    // The dev script starts alchemy dev with no credentials and no account state.
    const dev = built.text.get("dev.mjs") ?? "";
    expect(dev).toContain("localDevInvocation");
    expect(dev).toContain('new URL("./", import.meta.url)');
    const local = built.text.get("local-dev.mjs") ?? "";
    expect(local).toContain('"alchemy", "dev", "--stage", LOCAL_STAGE');
    expect(local).toContain("CLOUDFLARE_|ALCHEMY_|KIT_");
    // The stack file sits in the app's own folder, so the Worker project reaches it one folder up.
    expect(built.text.get("worker/types.ts")).toContain('from "../alchemy.run.ts"');
    const tsconfig = built.text.get("worker/tsconfig.json") ?? "";
    expect(tsconfig).toContain('"../alchemy.run.ts"');
    expect(tsconfig).toContain('"../infra/**/*.ts"');
    expect(tsconfig).not.toContain("../../../");
    expect(tsconfig).not.toContain("tooling/kit");
    // infra/app.ts ships empty: the app's own extension point, never a resource of the kit's.
    expect(built.text.get("infra/app.ts")).toContain("Effect.succeed({ env: {} })");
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
    expect(built.text.get("AGENTS.md")).toContain("use-pattern-pages");
    expect(built.text.get("AGENTS.md")).toContain(
      "blob/v2.1.1/docs/ui-patterns.md#9-linked-readings",
    );
    // The kit ships a recipe link. A Copier app owns its home page.
    if (!existsSync(resolve(process.cwd(), "../../kit-app.json"))) {
      expect(built.text.get("src/routes/index.tsx")).toContain(
        "kit.secretcity.dev/patterns/readings",
      );
    }
    expect([...built.text.keys()].some((path) => path.includes("patterns-readings"))).toBe(false);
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
    expect(built.text.has("cloudflare.config.ts")).toBe(false);
    expect(built.text.has("worker/vite-env.d.ts")).toBe(false);
  });

  test("the service explains a denied request without changing sign-in settings", () => {
    const service = built.text.get("service.yaml") ?? "";
    const source = new TextDecoder().decode(readTemplateFiles().get("service.yaml.tmpl"));
    expect(parseDocument(service).toJS().access).toEqual(parseDocument(source).toJS().access);
    expect(service).toContain("ACCESS_AUD");
    expect(service).not.toContain("declares the Access application");
    for (const text of [service, built.text.get("alchemy.run.ts") ?? ""]) {
      expect(text).toContain("401");
      expect(text).not.toContain("503");
    }
    expect(built.text.has("worker/entry.test.ts")).toBe(true);
  });

  test("declares its Worker in alchemy.run.ts with no resource of its own", () => {
    const stack = built.text.get("alchemy.run.ts") ?? "";
    expect(stack).toContain("Cloudflare.Worker(");
    expect(stack).toContain('main: "worker/index.ts"');
    expect(stack).not.toMatch(/D1|Website/);
    expect(built.text.get("worker/types.ts")).toContain('from "../alchemy.run.ts"');
    expect(built.text.get("worker/tsconfig.json")).toContain('"../alchemy.run.ts"');
    const service = built.text.get("service.yaml") ?? "";
    expect(service).toContain("configPath: alchemy.run.ts");
    expect(service).toContain("deploymentOwner: alchemy");
    const pkg = JSON.parse(built.text.get("package.json") ?? "{}") as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies.cf).toBeUndefined();
    expect(pkg.devDependencies.alchemy).toBe("catalog:");
    expect(pkg.scripts.dev).toBe("node dev.mjs");
    expect(built.text.has("dev.mjs")).toBe(true);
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
    "worker/types.ts": "the stack file is one folder up, not three",
    "worker/tsconfig.json":
      "the stack file is one folder up, and the kit's tooling folder is absent",
  };

  function appFiles(folder: string, prefix = ""): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(join(folder, prefix), { withFileTypes: true })) {
      if (isLocalTemplateEntry(entry.name, prefix)) continue;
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

  test("changes alchemy.run.ts not at all: the stack reads its identity from service.yaml", () => {
    expect(built.text.get("alchemy.run.ts")).toBe(
      readFileSync(join(templateApp, "../../alchemy.run.ts"), "utf8"),
    );
  });
});
