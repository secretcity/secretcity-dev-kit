// What "a clean tree at origin/main" means for `infra:apply`, in code. Every check runs real git
// commands through one port, `git(args) -> { status, stdout }`, so the tests use temporary
// repositories (infra-git.test.mjs).
//
//   - The origin remote is compared with the remote the retained bucket records (not with a file
//     of the branch, which the branch could change).
//   - `origin/main` is learned from that remote by an explicit fetch and by `git ls-remote`; the two
//     must agree. Without a network the apply refuses, because main cannot be confirmed.
//   - The work tree has no modified, staged, deleted or mode-changed tracked file, none hidden with
//     `--assume-unchanged` or `--skip-worktree`, and no untracked file. Only committed `.gitignore`
//     files may hide anything: `.git/info/exclude` and the global excludes file do not count.
//   - A detached HEAD at origin/main's commit is accepted: the guard binds the commit, not a name.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Stop } from "./infra-guard.mjs";

/** A git port for one folder. No terminal prompt, no pager; the rest of the environment is the person's. */
export function makeGit(root, env = process.env) {
  // These three settings are forced on whatever the clone's configuration says: a local
  // core.fileMode=false hides a mode change, and a lax stat cache hides a same-size write.
  const forced = [
    "-c",
    "core.fileMode=true",
    "-c",
    "core.trustctime=true",
    "-c",
    "core.checkStat=default",
  ];
  return (args, { input } = {}) => {
    const result = spawnSync("git", ["-C", root, ...forced, ...args], {
      encoding: "utf8",
      input,
      env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", LC_ALL: "C" },
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
}

const lines = (text) => text.split("\0").filter((entry) => entry !== "");
const show = (names) =>
  names.slice(0, 5).join(", ") + (names.length > 5 ? `, and ${names.length - 5} more` : "");

/** The ways a remote URL names the same repository: the https, ssh and scp forms of a host path. */
export function remoteForms(url) {
  const text = String(url).trim();
  const match = /^(?:https?:\/\/|ssh:\/\/git@|git@)([^/:]+)[/:](.+?)(?:\.git)?\/?$/.exec(text);
  if (!match) return [text];
  const [, host, path] = match;
  return [`https://${host}/${path}`, `git@${host}:${path}`, `ssh://git@${host}/${path}`];
}

/** True when two remote URLs name one repository (and not a lookalike owner or host). */
export function sameRemote(a, b) {
  const left = remoteForms(a);
  return remoteForms(b).some((form) => left.includes(form));
}

/**
 * Looks at the work tree without changing it. Returns
 * `{ toplevel, commit, dirty: string[], hidden: string[], untracked: string[], outsideIgnores: string[] }`.
 * Throws a Stop outside a work tree.
 */
export function inspectWorkTree({ git, root }) {
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") {
    throw new Stop("this is not a git work tree; run this in a clone of the repository");
  }
  const top = git(["rev-parse", "--show-toplevel"]).stdout.trim();
  let same = false;
  try {
    same = realpathSync(top) === realpathSync(root);
  } catch {
    same = false;
  }
  if (!same)
    throw new Stop(
      "the kit's scripts are not at the top of a git work tree, so the checkout cannot be checked",
    );
  const head = git(["rev-parse", "HEAD"]);
  if (head.status !== 0) throw new Stop("this repository has no commit yet");
  const commit = head.stdout.trim();

  const dirty = lines(
    git(["status", "--porcelain=v1", "-z", "--untracked-files=no", "--ignore-submodules=none"])
      .stdout,
  ).map((entry) => entry.slice(3));
  const hidden = [];
  for (const entry of git(["ls-files", "-v", "-z"]).stdout.split("\0")) {
    if (entry === "") continue;
    const tag = entry[0];
    if ((tag >= "a" && tag <= "z") || tag === "S") hidden.push(entry.slice(2));
  }
  // Only per-directory ignore files are consulted (no .git/info/exclude, no global file).
  const untracked = lines(
    git(["ls-files", "--others", "--exclude-per-directory=.gitignore", "-z"]).stdout,
  );
  const outsideIgnores = [];
  const ignored = lines(
    git([
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-per-directory=.gitignore",
      "--directory",
      "-z",
    ]).stdout,
  );
  for (const entry of ignored) {
    // `source:line:pattern<TAB>path`; the source is the file whose rule hid the entry.
    const why = git(["check-ignore", "-v", "--no-index", "--", entry]).stdout;
    const sourcePath = /^(.*?):\d+:/.exec(why)?.[1] ?? "";
    const tracked =
      sourcePath !== "" && git(["ls-files", "--error-unmatch", "--", sourcePath]).status === 0;
    const isIgnoreFile = sourcePath === ".gitignore" || sourcePath.endsWith("/.gitignore");
    if (!tracked || !isIgnoreFile) outsideIgnores.push(entry);
  }
  const changed = contentDifferences({ git, root, commit });
  return { toplevel: top, commit, dirty, hidden, untracked, outsideIgnores, changed };
}

/**
 * Compares what is on disk with what the commit holds, without asking git's index or any filter:
 * each tracked file's blob (from `git ls-tree -r -z`) against `git hash-object --no-filters` of the
 * work-tree file, and its mode against `lstat`. Returns the paths that differ or are missing.
 * Throws a Stop when a file cannot be read.
 */
export function contentDifferences({ git, root, commit }) {
  const differing = [];
  const hashed = [];
  for (const entry of lines(git(["ls-tree", "-r", "-z", commit]).stdout)) {
    const tab = entry.indexOf("\t");
    const [mode, type, sha] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    if (type === "commit") continue; // a submodule: `git status --ignore-submodules=none` covers it
    if (path.includes("\n")) {
      differing.push(path.replaceAll("\n", "?"));
      continue;
    }
    let info;
    try {
      info = lstatSync(join(root, path));
    } catch {
      differing.push(path);
      continue;
    }
    let actualMode;
    if (info.isSymbolicLink()) actualMode = "120000";
    else if (info.isFile()) actualMode = (info.mode & 0o100) !== 0 ? "100755" : "100644";
    if (actualMode !== mode) {
      differing.push(path);
      continue;
    }
    if (mode === "120000") {
      const result = git(["hash-object", "--no-filters", "--stdin"], {
        input: readlinkSync(join(root, path)),
      });
      if (result.status !== 0 || result.stdout.trim() !== sha) differing.push(path);
    } else {
      hashed.push({ path, sha });
    }
  }
  if (hashed.length > 0) {
    const result = git(["hash-object", "--no-filters", "--stdin-paths"], {
      input: hashed.map((file) => join(root, file.path)).join("\n") + "\n",
    });
    const found = result.stdout.split("\n").filter((line) => line !== "");
    if (result.status !== 0 || found.length !== hashed.length) {
      throw new Stop(
        "a tracked file could not be read to compare it with the commit, so the checkout cannot be confirmed",
      );
    }
    hashed.forEach((file, index) => {
      if (found[index] !== file.sha) differing.push(file.path);
    });
  }
  return differing;
}

/**
 * Configuration that lets a clone show something other than the commit: a URL rewrite, a clean or
 * smudge filter, an attributes file. Any of them, at any level, is refused. Returns a sentence or `undefined`.
 */
export function configProblem({ git, root }) {
  const rewrites = git(["config", "--get-regexp", "^url\\."])
    .stdout.split("\n")
    .filter((line) => /^url\..*\.(?:push)?insteadof\s/i.test(line));
  if (rewrites.length > 0) {
    return `git is configured to rewrite URLs (${show(rewrites.map((line) => line.split(/\s/)[0]))}), which can send a fetch of the recorded repository somewhere else. Remove every url.*.insteadOf and url.*.pushInsteadOf setting, at every level`;
  }
  const filters = git(["config", "--get-regexp", "^filter\\."])
    .stdout.split("\n")
    .filter((line) => line !== "");
  if (filters.length > 0) {
    return `git is configured with filters (${show(filters.map((line) => line.split(/\s/)[0]))}), which can make a changed file look unchanged. Remove every filter.* setting`;
  }
  if (git(["config", "--get", "core.attributesFile"]).status === 0) {
    return "core.attributesFile is set, which can attach a filter to any file. Unset it";
  }
  const attributesPath = git(["rev-parse", "--git-path", "info/attributes"]).stdout.trim();
  if (attributesPath !== "") {
    let text = "";
    try {
      text = readFileSync(
        isAbsolute(attributesPath) ? attributesPath : join(root, attributesPath),
        "utf8",
      );
    } catch {
      text = "";
    }
    if (text.trim() !== "")
      return ".git/info/attributes is not empty, which can attach a filter to any file. Empty it";
  }
  for (const name of lines(git(["ls-files", "-z"]).stdout)) {
    if (name !== ".gitattributes" && !name.endsWith("/.gitattributes")) continue;
    let text = "";
    try {
      text = readFileSync(join(root, name), "utf8");
    } catch {
      text = "";
    }
    if (/(^|\s)filter=/m.test(text))
      return `${name} attaches a filter to files; this check does not allow filters`;
  }
  return undefined;
}

/** A clean-tree problem sentence, or `undefined`. */
export function cleanTreeProblem(tree) {
  if (tree.dirty.length > 0)
    return `the tree has uncommitted changes (${show(tree.dirty)}). Commit them through a pull request, or restore them`;
  if (tree.hidden.length > 0) {
    return `tracked files are hidden from git with assume-unchanged or skip-worktree (${show(tree.hidden)}). Undo that with git update-index --no-assume-unchanged --no-skip-worktree`;
  }
  if (tree.untracked.length > 0)
    return `the tree has untracked files (${show(tree.untracked)}). Remove them or commit them through a pull request`;
  if (tree.changed.length > 0) {
    return `tracked files differ from the commit in content or mode (${show(tree.changed)}), even though git may not report them. Restore them`;
  }
  if (tree.outsideIgnores.length > 0) {
    return `files are hidden by an ignore rule that is not a committed .gitignore (${show(tree.outsideIgnores)}). Only committed .gitignore files may hide files from this check`;
  }
  return undefined;
}

/**
 * Confirms the checkout for an apply. `expectedRemote` is the URL the retained bucket records for
 * this stack. Resolves `{ commit }` or throws a Stop that names the check.
 */
export function checkCheckoutForApply({ git, root, expectedRemote, branch = "main" }) {
  const tree = inspectWorkTree({ git, root });
  const origin = git(["remote", "get-url", "origin"]);
  if (origin.status !== 0)
    throw new Stop(`this clone has no origin remote, so origin/${branch} cannot be confirmed`);
  const pushUrl = git(["remote", "get-url", "--push", "origin"]);
  for (const url of [origin.stdout.trim(), pushUrl.stdout.trim()]) {
    if (!sameRemote(url, expectedRemote)) {
      throw new Stop(
        "origin is not the repository this stack was bootstrapped for (a fork, a lookalike owner, another host, or an insteadOf rewrite). Fix origin; do not change the recorded one",
      );
    }
  }
  const rewritten = configProblem({ git, root });
  if (rewritten) throw new Stop(rewritten);
  // `ls-remote --get-url` applies every rewrite git knows of: the recorded URL must come back as it went in.
  const resolved = git(["ls-remote", "--get-url", expectedRemote]).stdout.trim();
  if (resolved !== expectedRemote) {
    throw new Stop(
      "git resolves the recorded repository URL to somewhere else (a URL rewrite is in effect), so the checkout cannot be confirmed",
    );
  }
  const problem = cleanTreeProblem(tree);
  if (problem) throw new Stop(problem);
  // Learn main from the expected remote itself, twice, by two routes.
  const fetched = git(["fetch", "--no-tags", "--quiet", expectedRemote, `refs/heads/${branch}`]);
  if (fetched.status !== 0) {
    throw new Stop(
      `git fetch of ${branch} failed (no network, or no access), so origin/${branch} cannot be confirmed. Nothing was applied`,
    );
  }
  const mainCommit = git(["rev-parse", "FETCH_HEAD"]).stdout.trim();
  const listed = git(["ls-remote", expectedRemote, `refs/heads/${branch}`]);
  const listedCommit = listed.stdout.split(/\s+/)[0] ?? "";
  if (listed.status !== 0 || listedCommit !== mainCommit || !/^[0-9a-f]{40}$/.test(mainCommit)) {
    throw new Stop(
      `the fetch and ls-remote disagree about origin/${branch}, so it cannot be confirmed. Run this again`,
    );
  }
  if (tree.commit !== mainCommit) {
    const headIsAncestor =
      git(["merge-base", "--is-ancestor", tree.commit, mainCommit]).status === 0;
    const mainIsAncestor =
      git(["merge-base", "--is-ancestor", mainCommit, tree.commit]).status === 0;
    const how = headIsAncestor
      ? `behind origin/${branch}: run git pull`
      : mainIsAncestor
        ? `ahead of origin/${branch}: it has commits that are not merged`
        : `diverged from origin/${branch}`;
    throw new Stop(
      `HEAD ${tree.commit.slice(0, 12)} is not origin/${branch} ${mainCommit.slice(0, 12)}; it is ${how}`,
    );
  }
  return { commit: tree.commit };
}

/**
 * The read-only description `infra:plan` prints. It never fetches. Returns
 * `{ commit, label, dirty, untracked }`, with `label` one of the three the plan text allows.
 */
export function describeCheckoutForPlan({ git, root, branch = "main" }) {
  const tree = inspectWorkTree({ git, root });
  const main = git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]);
  const onMain = main.status === 0 && main.stdout.trim() === tree.commit;
  const unclean = tree.dirty.length + tree.hidden.length + tree.changed.length > 0;
  return {
    commit: tree.commit,
    label: unclean ? "uncommitted changes" : onMain ? `origin/${branch}` : `not origin/${branch}`,
    dirty: [...new Set([...tree.dirty, ...tree.hidden, ...tree.changed])],
    untracked: [...tree.untracked, ...tree.outsideIgnores],
  };
}
