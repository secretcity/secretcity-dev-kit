import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vite-plus/test";

// Run the actual reader from a relocated package, including files left by an older sync.
function readFromCopy(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    mkdirSync(join(root, "src"));
    copyFileSync(
      new URL("./template-files.ts", import.meta.url),
      join(root, "src/template-files.ts"),
    );
    const keep = [
      ".env.example",
      ".dev.vars.example",
      ".gitignore",
      ".vscode/extensions.json",
      ".claude/commands/build.md",
      "src/app/settings.local.json",
      "public/app/mcp.json",
      "public/sw.js",
      "public/app/asset.txt",
      "src/app/local.ts",
      "migrations/0142_local.sql",
    ];
    for (const kind of ["app", "service"]) {
      for (const name of [
        ...keep,
        ".env",
        ".ENV.local",
        ".dev.vars",
        ".dev.vars.preview",
        "public/app/.env.test",
        "migrations/.env",
        ".alchemy/state",
        ".factory/snapshot",
        ".tanstack/cache",
        ".vite/build",
        ".vite-hooks/config",
        ".cloudflare/output",
        ".wrangler/state",
        "dist/entry.js",
        "dist-ssr/entry.js",
        "node_modules/demo/index.js",
        ".git/config",
        "logs/old.log",
        "worker/debug.log",
        "worker/tmp.local",
        ".DS_Store",
        ".mcp.json",
        ".envrc",
        ".npmrc",
        ".netrc",
        ".ok/session",
        ".pi/config.json",
        ".opencode/state",
        "opencode.json",
        "CLAUDE.local.md",
        "nested/.claude/worktrees/copy/app.ts",
        ".claude/settings.local.json",
        ".idea/workspace.xml",
        ".vscode/launch.json",
        "src/app/.file.swp",
        "npm-debug.log.1",
        "pnpm-debug.log.2",
        "yarn-error.log.latest",
      ]) {
        const file = join(root, "template", kind, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, "test fixture");
      }
    }
    const result = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { readTemplateFiles, readServiceTemplateFiles } from "./src/template-files.ts";
      console.log(JSON.stringify([[...readTemplateFiles().keys()], [...readServiceTemplateFiles().keys()]]));
    `,
      ],
      { cwd: root, encoding: "utf8" },
    );
    const wanted = keep.sort();
    expect(JSON.parse(result)).toEqual([wanted, wanted]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("both template readers leave local state out and keep examples and app files", () => {
  readFromCopy("kit-inputs-");
});

test("template readers work under a checkout path with spaces, percent and hash", () => {
  readFromCopy("kit copy % # ");
});
