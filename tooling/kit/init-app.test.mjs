import { expect, test } from "vite-plus/test";
import { parseIdentity, rewriteFiles } from "./init-app.mjs";

// The kit's files as a fresh copy has them. A fixture, not the files on disk: an app built from the
// kit renames its own resources, and this test must keep passing there.
const files = {
  "service.yaml": `schemaVersion: 3
id: secretcity-dev-kit
app: kit
kind: web
repository: secretcity/secretcity-dev-kit
lifecycle: active
baseline:
  version: 0.5.0
brand:
  name: "Agent dev kit"
  tile: a
cloudflare:
  configPath: alchemy.run.ts
  deploymentOwner: alchemy
`,
  "package.json": `${JSON.stringify({ name: "secretcity-dev-kit", private: true }, null, 2)}\n`,
  "apps/web/index.html": `<!doctype html>
<html lang="en">
  <head>
    <title>Agent dev kit</title>
    <meta name="application-name" content="Agent dev kit" />
  </head>
</html>
`,
};

test("kit:init renames the service, package, title and brand together", () => {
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

  expect(out["service.yaml"]).toContain("schemaVersion: 3\n");
  expect(out["service.yaml"]).toContain("id: chores\napp: chores\n");
  expect(out["service.yaml"]).toContain("baseline:\n  version: 0.5.0\n");
  expect(out["service.yaml"]).toContain("repository: you/chores\n");
  expect(out["service.yaml"]).toContain('brand:\n  name: "Chores"\n  tile: c\ncloudflare:');
  expect(JSON.parse(out["package.json"]).name).toBe("chores");
  // The stack takes the Worker and database names from service.yaml `id`, so no other file holds them.
  expect(out["service.yaml"]).not.toContain("secretcity-dev-kit");
  expect(Object.keys(out)).not.toContain("alchemy.run.ts");
  expect(out["apps/web/index.html"]).toContain("<title>Chores</title>");
});

test("kit:init rejects a tile that is not one lowercase letter", () => {
  expect(() =>
    parseIdentity(["--id", "x", "--repository", "a/b", "--name", "X", "--tile", "XY"]),
  ).toThrow(/--tile/);
});

test("kit:init keeps the stack id and gives the app its own app id", () => {
  const identity = parseIdentity([
    "--id",
    "agentic-inbox",
    "--app",
    "inbox",
    "--repository",
    "you/inbox",
    "--name",
    "Inbox",
    "--tile",
    "i",
  ]);
  const out = Object.fromEntries(rewriteFiles(identity, files));

  expect(out["service.yaml"]).toContain("id: agentic-inbox\napp: inbox\n");
});

test("kit:init rejects an app id that is not kebab-case", () => {
  expect(() =>
    parseIdentity([
      "--id",
      "x",
      "--app",
      "My_App",
      "--repository",
      "a/b",
      "--name",
      "X",
      "--tile",
      "x",
    ]),
  ).toThrow(/--app/);
});

test("--theme sets brand.theme, and a theme the copy already names is kept without it", () => {
  const args = ["--id", "chores", "--repository", "you/chores", "--name", "Chores", "--tile", "c"];
  const service = (identity, source = files["service.yaml"]) =>
    Object.fromEntries(rewriteFiles(identity, { ...files, "service.yaml": source }))[
      "service.yaml"
    ];

  expect(service(parseIdentity([...args, "--theme", "acme"]))).toContain(
    "  tile: c\n  theme: acme\n",
  );
  expect(service(parseIdentity(args))).not.toContain("theme:");
  const withTheme = files["service.yaml"].replace("  tile: a\n", "  tile: a\n  theme: acme\n");
  expect(service(parseIdentity(args), withTheme)).toContain("  theme: acme\n");
  expect(() => parseIdentity([...args, "--theme", "Acme"])).toThrow(/--theme/);
});

test("--forge gitlab writes service.yaml forge and takes a group/project path", () => {
  const args = ["--id", "chores", "--name", "Chores", "--tile", "c"];
  const identity = parseIdentity([
    ...args,
    "--repository",
    "team/apps/chores",
    "--forge",
    "gitlab",
  ]);
  const service = Object.fromEntries(rewriteFiles(identity, files))["service.yaml"];
  expect(service).toContain("repository: team/apps/chores\nforge: gitlab\n");
  expect(() => parseIdentity([...args, "--repository", "team/apps/chores"])).toThrow(/GitHub/);
  expect(() => parseIdentity([...args, "--repository", "a/b", "--forge", "svn"])).toThrow(
    /--forge/,
  );
});

test("other brand keys the copy sets, such as credit, are kept", () => {
  const args = ["--id", "chores", "--repository", "you/chores", "--name", "Chores", "--tile", "c"];
  const source = files["service.yaml"].replace(
    "  tile: a\n",
    "  tile: a\n  credit:\n    label: Built with our kit\n    href: https://example.com/kit\n",
  );
  const service = Object.fromEntries(
    rewriteFiles(parseIdentity(args), { ...files, "service.yaml": source }),
  )["service.yaml"];
  expect(service).toContain(
    "  tile: c\n  credit:\n    label: Built with our kit\n    href: https://example.com/kit\n",
  );
});

test("the Worker test's example hostname follows the stack id", () => {
  const args = ["--id", "chores", "--repository", "you/chores", "--name", "Chores", "--tile", "c"];
  const out = Object.fromEntries(
    rewriteFiles(parseIdentity(args), {
      ...files,
      "apps/web/worker/entry.test.ts": 'const url = "https://secretcity-dev-kit.example/api";\n',
    }),
  );
  expect(out["apps/web/worker/entry.test.ts"]).toBe('const url = "https://chores.example/api";\n');
});

test("kit:init drops the kit's eval commands and workspace entry, which an app made from the kit does not carry", () => {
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
  const out = Object.fromEntries(
    rewriteFiles(identity, {
      ...files,
      "package.json": `${JSON.stringify(
        {
          name: "secretcity-dev-kit",
          scripts: {
            ready: "vp check",
            evals: "node evals/run.mjs",
            "evals:graders": "vp -C evals run test:graders",
          },
        },
        null,
        2,
      )}\n`,
      "pnpm-workspace.yaml":
        "packages:\n  - apps/*\n  - packages/*\n  - tooling/*\n  - evals\n\ncatalogMode: prefer\n",
    }),
  );
  expect(JSON.parse(out["package.json"]).scripts).toEqual({ ready: "vp check" });
  expect(out["pnpm-workspace.yaml"]).toBe(
    "packages:\n  - apps/*\n  - packages/*\n  - tooling/*\n\ncatalogMode: prefer\n",
  );
});
