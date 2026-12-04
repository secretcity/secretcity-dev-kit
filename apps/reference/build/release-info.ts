import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReleaseInfo } from "../src/patterns/release-links.ts";

/** Asks Git for the full commit at `repoRoot`. Throws when Git is missing or it is not a repository. */
function gitCommit(repoRoot: string): string {
  return execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/** The commit string used when Git cannot say. */
export const UNKNOWN_COMMIT = "unknown";

/**
 * Reads the release the site is built from: the `version` of the root `package.json`, its tag
 * (`v<version>`) and the commit Git is at. Without Git (a source archive, a build image with no
 * `git`) the commit is `unknown`; the build does not fail. `readCommit` is injected by tests.
 */
export function readReleaseInfo(
  repoRoot: string,
  readCommit: (repoRoot: string) => string = gitCommit,
): ReleaseInfo {
  const manifest = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    version?: unknown;
  };
  const release = manifest.version;
  if (typeof release !== "string" || !/^\d+\.\d+\.\d+$/.test(release)) {
    throw new Error(`The root package.json has no x.y.z version (found ${String(release)}).`);
  }
  let commit = UNKNOWN_COMMIT;
  try {
    const found = readCommit(repoRoot).trim();
    if (/^[0-9a-f]{40}$/.test(found)) commit = found;
  } catch {
    // No Git: the site still builds.
  }
  return { release, tag: `v${release}`, commit };
}
