// The copy is made to look as though it was copied from release candidate 1; a scratch clone of the kit,
// one commit ahead and tagged release candidate 2, is the newer release. The app has a change of its own
// (a line in its README) that the update must keep.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { NEXT_TAG, RELEASE_CHANGES, prepareRelease } from "../../lib/kit-release.mjs";

export default async function setup({ dir, root, sha, runDir, folder }) {
  const kitDir = join(runDir, `${folder}-kit`);
  appendFileSync(
    join(dir, "README.md"),
    "\nEval app note: this line is ours and must survive the update.\n",
  );
  prepareRelease({ root, sha, kitDir, appDir: dir, changes: RELEASE_CHANGES });
  // The agent reads the clone (Copier does, through git); it never writes it.
  return { kit: kitDir, tag: NEXT_TAG, readable: [kitDir] };
}
