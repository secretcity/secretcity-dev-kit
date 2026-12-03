// What must be true before the reference site is applied (docs/reference-site.md): the checkout is
// the `release` branch, clean, and at the commit of the tag the root package.json version names.
// The owner moves `release` to each tag; this only reads. The pure part is `releaseProblems`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REFERENCE_RELEASE_BRANCH } from "../../apps/reference/stack-settings.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The reasons this checkout is not a release to apply, empty when it is one. Every field comes
 * from Git: `version` from package.json, `tagCommit` is what `v<version>` points at (or undefined
 * when the tag does not exist here), `head` is HEAD, `branchCommit` is `origin/release` (undefined
 * when this checkout does not have it) and `dirty` says whether the tree has uncommitted changes.
 */
export function releaseProblems({ version, tagCommit, head, branchCommit, dirty }) {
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
  if (branchCommit !== undefined && branchCommit !== head) {
    problems.push(
      `HEAD is ${head.slice(0, 12)} but origin/${REFERENCE_RELEASE_BRANCH} is ${branchCommit.slice(0, 12)}; switch to it with \`git switch --detach origin/${REFERENCE_RELEASE_BRANCH}\`.`,
    );
  }
  if (dirty) problems.push("the working tree has uncommitted changes.");
  return problems;
}

const git = (...args) =>
  execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
const gitOrUndefined = (...args) => {
  try {
    return git(...args);
  } catch {
    return undefined;
  }
};

/** Reads the checkout and returns `{ tag, head, problems }`. */
export function readRelease() {
  const version = JSON.parse(readFileSync(`${root}package.json`, "utf8")).version;
  const head = git("rev-parse", "HEAD");
  const state = {
    version,
    head,
    tagCommit: gitOrUndefined("rev-parse", "--verify", "--quiet", `refs/tags/v${version}^{commit}`),
    branchCommit: gitOrUndefined(
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/remotes/origin/${REFERENCE_RELEASE_BRANCH}^{commit}`,
    ),
    dirty: git("status", "--porcelain") !== "",
  };
  return { tag: `v${version}`, head, problems: releaseProblems(state) };
}
