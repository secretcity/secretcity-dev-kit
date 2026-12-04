// What must be true before the reference site is applied (docs/reference-site.md): the checkout is
// the `release` branch, clean, and at the commit of the tag the root package.json version names.
// The owner moves `release` to each tag; this only reads. The pure part is `releaseProblems`.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REFERENCE_RELEASE_BRANCH } from "../../apps/reference/stack-settings.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The reasons this checkout is not a release to apply, empty when it is one. Every field comes
 * from Git: `version` from package.json, `tagCommit` is what `v<version>` points at (or undefined
 * when the tag does not exist here), `tagType` is what `git cat-file -t` says about the tag (an
 * annotated tag is `tag`), `head` is HEAD, `branchCommit` is `origin/release` (undefined when this
 * checkout does not have it), `unexpected` lists every path Git reports as changed, untracked or
 * ignored that the build or the apply could read (see {@link readRelease}) and `envFiles` lists
 * `apps/reference/.env*` files, which Alchemy would read in the folder it starts in.
 */
export function releaseProblems({
  version,
  tagCommit,
  tagType = "tag",
  head,
  branchCommit,
  unexpected = [],
  envFiles = [],
}) {
  const problems = [];
  if (!/^\d+\.\d+\.\d+$/.test(String(version))) {
    problems.push(`the root package.json version ${JSON.stringify(version)} is not x.y.z.`);
    return problems;
  }
  const tag = `v${version}`;
  if (tagCommit === undefined) {
    problems.push(`the tag ${tag} is not in this checkout; run \`git fetch origin --tags\`.`);
  } else if (tagCommit !== head) {
    problems.push(
      `HEAD is ${head.slice(0, 12)} but ${tag} is ${tagCommit.slice(0, 12)}; the ${REFERENCE_RELEASE_BRANCH} branch must be at the tag.`,
    );
  }
  if (tagCommit !== undefined && tagType !== "tag") {
    problems.push(
      `${tag} is a ${tagType === "commit" ? "lightweight" : tagType} tag; a release is an annotated tag (git tag -a).`,
    );
  }
  if (branchCommit !== undefined && branchCommit !== head) {
    problems.push(
      `HEAD is ${head.slice(0, 12)} but origin/${REFERENCE_RELEASE_BRANCH} is ${branchCommit.slice(0, 12)}; switch to it with \`git switch --detach origin/${REFERENCE_RELEASE_BRANCH}\`.`,
    );
  }
  if (envFiles.length > 0) {
    problems.push(
      `${envFiles.join(", ")} would be read by Alchemy and could change the plan (for example turn the domain on); remove it.`,
    );
  }
  if (unexpected.length > 0) {
    const shown = unexpected.slice(0, 5).join(", ");
    problems.push(
      `the checkout has changed, untracked or ignored files the build or apply could read: ${shown}${unexpected.length > 5 ? `, and ${unexpected.length - 5} more` : ""}.`,
    );
  }
  return problems;
}

const gitRaw = (...args) =>
  execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
const git = (...args) => gitRaw(...args).trim();
const gitOrUndefined = (...args) => {
  try {
    return git(...args);
  } catch {
    return undefined;
  }
};

/**
 * What the build and the apply read: the whole tree for changes and untracked files, and, in the
 * two folders the site is built from, ignored files as well. `--untracked-files=all` and
 * `--ignored` override `status.showUntrackedFiles` and `.gitignore`, but `.git/info/exclude` is
 * ignored by neither, so `--ignored` is what shows a file listed there. Dependencies, build output
 * and Alchemy's own folder, at the package roots, are not inputs and are left out.
 */
const SCOPE = [
  "apps/reference",
  "packages",
  // Anchored at the package roots, so a folder of that name inside a source folder still counts:
  // the router builds apps/reference/src/routes/dist/x.tsx.
  ":(exclude)apps/reference/node_modules",
  ":(exclude)apps/reference/dist",
  ":(exclude)apps/reference/.alchemy",
  ":(exclude,glob)packages/*/node_modules/**",
  ":(exclude,glob)packages/*/dist/**",
  ":(exclude)node_modules",
];

function unexpectedPaths() {
  const lines = [
    ...gitRaw("status", "--porcelain", "--untracked-files=all").split("\n"),
    ...gitRaw("status", "--porcelain", "--untracked-files=all", "--ignored", "--", ...SCOPE).split(
      "\n",
    ),
  ].filter((line) => line !== "");
  return [...new Set(lines.map((line) => line.slice(3)))].sort();
}

/**
 * Tracked files Git has been told to stop looking at: `git update-index --assume-unchanged` (a
 * lowercase flag in `ls-files -v`) and `--skip-worktree` (`S`). A change to one shows in no status.
 */
function hiddenTrackedFiles() {
  return gitRaw("ls-files", "-v", "-z")
    .split("\0")
    .filter((entry) => entry !== "" && (/^[a-z]/.test(entry) || entry.startsWith("S ")))
    .map((entry) => `${entry.slice(2)} (hidden from status)`);
}

function envFilesIn(folder) {
  try {
    return readdirSync(join(root, folder))
      .filter((name) => name === ".env" || name.startsWith(".env."))
      .map((name) => `${folder}/${name}`);
  } catch {
    return [];
  }
}

/** Reads the checkout and returns `{ tag, head, problems }`. */
export function readRelease() {
  const version = JSON.parse(readFileSync(`${root}package.json`, "utf8")).version;
  const head = git("rev-parse", "HEAD");
  const tagRef = `refs/tags/v${version}`;
  const state = {
    version,
    head,
    tagCommit: gitOrUndefined("rev-parse", "--verify", "--quiet", `${tagRef}^{commit}`),
    tagType: gitOrUndefined("cat-file", "-t", tagRef),
    branchCommit: gitOrUndefined(
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/remotes/origin/${REFERENCE_RELEASE_BRANCH}^{commit}`,
    ),
    unexpected: [...unexpectedPaths(), ...hiddenTrackedFiles()],
    envFiles: envFilesIn("apps/reference"),
  };
  return { tag: `v${version}`, head, problems: releaseProblems(state) };
}
