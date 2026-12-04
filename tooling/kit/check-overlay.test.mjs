import { expect, test } from "vite-plus/test";
import {
  differsOnlyIn,
  outgoingProblems,
  overlayProblems,
  parseOverlay,
  withoutBlock,
} from "./check-overlay.mjs";

const overlay = parseOverlay(
  JSON.stringify({
    repository: "acme/kit-overlay",
    core: { tag: "v1.1.0" },
    paths: ["packages/ui/themes/acme/", "AGENTS.overlay.md"],
    values: { "service.yaml": ["brand.theme", "forge"] },
    forbidden: ["git.acme.internal"],
  }),
);

const files = (core, copy) => (path, side) => (side === "core" ? core[path] : copy[path]);

test("the manifest needs the release tag and the copy's paths", () => {
  expect(overlay.core).toEqual({ remote: "upstream", tag: "v1.1.0" });
  expect(() => parseOverlay("{}")).toThrow(/core\.tag/);
  expect(() =>
    parseOverlay(
      JSON.stringify({ repository: "acme/kit-overlay", core: { tag: "v1" }, paths: ["../x"] }),
    ),
  ).toThrow(/relative/);
});

test("the copy's own files, generated outputs and the manifest pass", () => {
  const changed = [
    "packages/ui/themes/acme/tokens.json",
    "AGENTS.overlay.md",
    "kit-overlay.json",
    "packages/ui/src/tokens.css",
    "apps/web/public/favicon.svg",
    "packages/create-app/template/app/src/brand.ts",
  ];
  expect(overlayProblems(changed, overlay, files({}, {}))).toEqual([]);
});

test("a kit file changed, or a file added outside the copy's paths, fails", () => {
  const read = files({ "tooling/kit/deploy.mjs": "a" }, { "tooling/kit/deploy.mjs": "b" });
  expect(overlayProblems(["tooling/kit/deploy.mjs", "notes.md"], overlay, read)).toEqual([
    { path: "tooling/kit/deploy.mjs", reason: "a kit file, changed" },
    { path: "notes.md", reason: "added outside the copy's paths" },
  ]);
});

test("a values file may set its listed keys and nothing else", () => {
  const core = "id: kit\nbrand:\n  name: Kit\n  tile: k\n";
  const ok = "id: kit\nforge: gitlab\nbrand:\n  name: Kit\n  tile: k\n  theme: acme # the copy's\n";
  const bad = "id: other\nbrand:\n  name: Kit\n  tile: k\n  theme: acme\n";
  expect(differsOnlyIn(core, ok, ["brand.theme", "forge"])).toBe(true);
  expect(differsOnlyIn(core, bad, ["brand.theme", "forge"])).toBe(false);
  expect(
    overlayProblems(
      ["service.yaml"],
      overlay,
      files({ "service.yaml": core }, { "service.yaml": bad }),
    ),
  ).toEqual([
    {
      path: "service.yaml",
      reason: "changed beyond the keys the copy may set (brand.theme, forge)",
    },
  ]);
});

test("the design-system page may differ in its generated token block only", () => {
  const page = (block, prose) =>
    `# Design\n${prose}\n<!-- tokens:begin (generated) -->\n${block}\n<!-- tokens:end -->\nEnd\n`;
  const read = (copy) =>
    files({ "docs/design-system.md": page("red", "Prose") }, { "docs/design-system.md": copy });
  expect(overlayProblems(["docs/design-system.md"], overlay, read(page("blue", "Prose")))).toEqual(
    [],
  );
  expect(
    overlayProblems(["docs/design-system.md"], overlay, read(page("blue", "Edited"))),
  ).toHaveLength(1);
  expect(
    withoutBlock("a<!-- tokens:begin x -->y<!-- tokens:end -->b", [
      "<!-- tokens:begin",
      "<!-- tokens:end -->",
    ]),
  ).toBe("a<!-- tokens:end -->b");
});

test("a commit for the kit must touch no copy file and carry no forbidden text", () => {
  expect(
    outgoingProblems({ files: ["tooling/kit/deploy.mjs"], addedLines: ["+fix"] }, overlay),
  ).toEqual([]);
  const problems = outgoingProblems(
    {
      files: ["tooling/kit/deploy.mjs", "AGENTS.overlay.md", "service.yaml"],
      addedLines: ["+  url: https://git.acme.internal/x"],
    },
    overlay,
  );
  expect(problems).toHaveLength(3);
  expect(problems[2]).toMatch(/git\.acme\.internal/);
});

test("index.html may differ in the title and default description brand:generate writes", () => {
  const page = (title, extra = "") =>
    `<meta name="description" content="${title}, built on Cloudflare Workers." />${extra}<title>${title}</title>`;
  const read = (copy) =>
    files({ "apps/web/index.html": page("Kit") }, { "apps/web/index.html": copy });
  expect(overlayProblems(["apps/web/index.html"], overlay, read(page("Acme kit")))).toEqual([]);
  expect(
    overlayProblems(["apps/web/index.html"], overlay, read(page("Acme kit", "<script></script>"))),
  ).toHaveLength(1);
});

test("an overlay builds on a release tag only, never HEAD or a branch", () => {
  const base = {
    repository: "acme/kit-overlay",
    paths: ["AGENTS.overlay.md"],
    values: {},
    forbidden: [],
  };
  for (const tag of ["HEAD", "main", "v1", "v1.2", "v1.2.0-rc.1", "1.2.0", ""]) {
    expect(() => parseOverlay(JSON.stringify({ ...base, core: { tag } })), tag).toThrow(
      /core\.tag/,
    );
  }
  expect(() => parseOverlay(JSON.stringify({ ...base, core: { tag: "v1.2.0" } }))).not.toThrow();
});

test("an overlay's paths follow the limits of an app's, and never name the manifests or the snapshot", () => {
  const parse = (...paths) =>
    parseOverlay(
      JSON.stringify({
        repository: "acme/kit-overlay",
        core: { tag: "v1.2.0" },
        paths,
        values: {},
        forbidden: [],
      }),
    );
  for (const entry of [
    "kit-app.json",
    "kit-overlay.json",
    "tooling/kit/kit-files.json",
    "apps/web/worker/entry.ts",
    "tooling/",
    "AGENTS.md",
    "apps/web/src/routes/profile.tsx",
    "apps/web/src/routes/__root.lazy.tsx",
    "apps/WEB/",
    "migrations/9001_x.sql",
  ]) {
    expect(() => parse(entry), entry).toThrow();
  }
  expect(() =>
    parse(
      "packages/ui/themes/acme/",
      "AGENTS.overlay.md",
      "CHANGELOG.overlay.md",
      "apps/web/src/routes/",
    ),
  ).not.toThrow();
});
