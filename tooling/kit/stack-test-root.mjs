// Where the tests that build a copy of the stack make their temporary folders: `dist/kit-tests/` at
// the repository root. Node still finds the root's packages from there and can strip the types of
// the stack file (it refuses to under `node_modules`), git ignores `dist`, and `catalog:validate`
// skips it, so a test that is killed half way (a Ctrl-C during `vp test`) leaves nothing that breaks
// the catalog check.
import { parse, stringify } from "yaml";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The folder to put a temporary copy in; made if it does not exist. */
export function stackTestRoot(root) {
  const folder = join(root, "dist", "kit-tests");
  mkdirSync(folder, { recursive: true });
  return folder;
}

/** Replace the app's deployment settings before a test adds its own adoption or state policy. */
export function stackTestManifest(root, alchemy) {
  const manifest = parse(readFileSync(join(root, "service.yaml"), "utf8"));
  delete manifest.alchemy;
  if (alchemy !== undefined) manifest.alchemy = alchemy;
  return stringify(manifest);
}
