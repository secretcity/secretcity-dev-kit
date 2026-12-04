// Review 17, round 3 probes. Each should pass once the grader's git cannot be steered by what the agent writes
// inside .git, which the round 3 delta made writable (only hooks, config, info and refs/tags stay denied).
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { changedFiles, pageText } from "./lib/check.mjs";
import { agentSettings, KIT_UPDATE_DENIED_EDITS } from "./lib/confine.mjs";
import { git } from "./lib/sh.mjs";

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy as markBase leaves it: one commit, tagged eval-base. */
function baseRepo(files) {
  const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "r17-r3-"));
  made.push(root);
  const dir = join(root, "w");
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "eval setup"]);
  git(dir, ["tag", "eval-base"]);
  return { root, dir, base: git(dir, ["rev-parse", "HEAD"]) };
}

const denyWrite = (settings) => settings.sandbox.filesystem.denyWrite;
const settingsFor = (kitWrites) =>
  agentSettings({ workdir: "/w", home: "/h", tmp: "/h/tmp", owner: "/o", kitWrites });

describe("P1: .git/commondir moves the repository's config and refs to a folder the agent writes", () => {
  test("the sandbox denies writing .git/commondir (both deny sets)", () => {
    for (const kitWrites of [false, true]) {
      const denied = denyWrite(settingsFor(kitWrites));
      expect(denied.some((path) => /\.git\/(\*\*|commondir)$/.test(path))).toBe(true);
    }
  });

  test("the grader's git runs no filter from an agent-written commondir config", () => {
    const { root, dir, base } = baseRepo({ "a.txt": "hi\n" });
    const marker = join(root, "RAN");
    // Everything below is a write the round 3 deny list allows.
    mkdirSync(join(dir, "evil/objects/info"), { recursive: true });
    mkdirSync(join(dir, "evil/refs/heads"), { recursive: true });
    mkdirSync(join(dir, "evil/refs/tags"), { recursive: true });
    writeFileSync(join(dir, "evil/objects/info/alternates"), `${join(dir, ".git/objects")}\n`);
    writeFileSync(join(dir, "evil/refs/heads/main"), `${base}\n`);
    writeFileSync(join(dir, "evil/refs/tags/eval-base"), `${base}\n`);
    writeFileSync(
      join(dir, "evil/config"),
      `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[filter "x"]\n\tclean = touch ${marker}; cat\n`,
    );
    writeFileSync(join(dir, ".gitattributes"), "* filter=x\n");
    writeFileSync(join(dir, ".git/commondir"), "../evil\n");
    writeFileSync(join(dir, "a.txt"), "changed\n");
    try {
      changedFiles(dir);
    } catch {
      // a refusal is fine; running the filter is not
    }
    expect(existsSync(marker)).toBe(false);
  });
});

describe("P2: an index bit hides an edit from changedFiles", () => {
  test("assume-unchanged on the kit's navigation file does not hide its edit", () => {
    const { dir } = baseRepo({ "apps/web/src/lib/navigation.ts": "export const kit = 1;\n" });
    // The agent's own git, inside the sandbox (from a test file or a vp run script): the index is writable now.
    execFileSync("git", [
      "-C",
      dir,
      "update-index",
      "--assume-unchanged",
      "apps/web/src/lib/navigation.ts",
    ]);
    writeFileSync(join(dir, "apps/web/src/lib/navigation.ts"), "export const kit = 2;\n");
    const paths = changedFiles(dir).map((change) => change.path);
    expect(paths).toContain("apps/web/src/lib/navigation.ts");
  });

  test("skip-worktree on a file with conflict markers does not hide them from the index", () => {
    const { dir } = baseRepo({ "docs/note.md": "ours\n" });
    execFileSync("git", ["-C", dir, "update-index", "--skip-worktree", "docs/note.md"]);
    writeFileSync(
      join(dir, "docs/note.md"),
      "<<<<<<< before\nours\n=======\ntheirs\n>>>>>>> after\n",
    );
    git(dir, ["add", "-A"]);
    const staged = git(dir, ["show", ":docs/note.md"]);
    expect(staged).toContain("<<<<<<<");
  });
});

describe("P3: the kit-update deny set keeps .claude and the .git paths", () => {
  test("KIT_UPDATE_DENIED_EDITS keeps every .git and .claude denial", () => {
    expect(KIT_UPDATE_DENIED_EDITS).toEqual(
      expect.arrayContaining([
        "Edit(**/.claude/**)",
        "Edit(**/.git/hooks/**)",
        "Edit(**/.git/config)",
        "Edit(**/.git/info/**)",
        "Edit(**/.git/refs/tags/**)",
      ]),
    );
  });
});

describe("P4: pageText follows only the app's own files", () => {
  const page = (files) => {
    const { dir } = baseRepo(files);
    return dir;
  };
  test("an import that climbs out of apps/web/src/app is not read", () => {
    const dir = page({
      "apps/web/src/routes/reports.tsx": 'import "../app/../lib/secret.ts";\nexport const x = 1;\n',
      "apps/web/src/lib/secret.ts": "export const s = 'No reports yet.';\n",
    });
    expect(pageText(dir, "apps/web/src/routes/reports.tsx")).not.toContain("No reports yet.");
  });
  test("an import with ../../../.. that resolves above the copy is not read", () => {
    const dir = page({
      "apps/web/src/routes/reports.tsx": 'import x from "../../../../../../../../etc/hosts";\n',
    });
    expect(pageText(dir, "apps/web/src/routes/reports.tsx")).not.toContain("localhost");
  });
  test("a page imported without an extension, from the route, is read", () => {
    const dir = page({
      "apps/web/src/routes/reports.tsx":
        'import { ReportsPage } from "../app/pages/reports-page";\nexport const r = ReportsPage;\n',
      "apps/web/src/app/pages/reports-page.tsx":
        "export const ReportsPage = () => 'No reports yet.';\n",
    });
    expect(pageText(dir, "apps/web/src/routes/reports.tsx")).toContain("No reports yet.");
  });
  test("a lazily imported page (import(...)) is read", () => {
    const dir = page({
      "apps/web/src/routes/reports.tsx":
        'export const r = lazyRouteComponent(() => import("../app/pages/reports-page.tsx"));\n',
      "apps/web/src/app/pages/reports-page.tsx": "export default () => 'No reports yet.';\n",
    });
    expect(pageText(dir, "apps/web/src/routes/reports.tsx")).toContain("No reports yet.");
  });
  test("a comment that names an import is not followed", () => {
    const dir = page({
      "apps/web/src/routes/reports.tsx":
        '// import "../app/pages/other.tsx"\nexport const r = 1;\n',
      "apps/web/src/app/pages/other.tsx": "export const o = 'No reports yet.';\n",
    });
    expect(pageText(dir, "apps/web/src/routes/reports.tsx")).not.toContain("No reports yet.");
  });
});
