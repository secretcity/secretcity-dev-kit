// The copy is made to look as though it was copied from release candidate 1, with a newer release
// (candidate 2, which edits kit files and adds a doc) waiting in a scratch clone. The agent is not told to
// take it: the grader takes it, on a clone of whatever the agent built, to see whether it applies cleanly.
import { join } from "node:path";
import { RELEASE_CHANGES, prepareRelease } from "../../lib/kit-release.mjs";

export default async function setup({ dir, root, sha, runDir, folder }) {
  prepareRelease({
    root,
    sha,
    kitDir: join(runDir, `${folder}-kit`),
    appDir: dir,
    changes: RELEASE_CHANGES,
  });
  return {};
}
