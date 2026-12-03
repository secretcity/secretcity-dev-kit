// `vp run state:check`: is Alchemy's state store in this account missing, current or outdated, and
// is the retained export bucket there? Read-only: it makes GET requests to the Cloudflare API and
// nothing else. It never creates, upgrades or writes anything, and it never starts Alchemy (so
// Alchemy's create-on-first-use cannot run); `CI=true` is still set for anything it might start.
//
// Exit codes (docs/state.md):
//   0   current: the store is current and the export bucket is present
//   10  missing: no store Worker in the account
//   11  outdated: the store is older than this kit's Alchemy, its domain is not attached, or the
//       export bucket is missing. `vp run state:bootstrap` fixes all three
//   20  cannot tell: no credentials, a refused read, a store newer than this Alchemy, or any
//       answer the check does not trust. Nothing is assumed missing
//   2   usage error
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CHECK_EXIT,
  checkExitCode,
  checkReport,
  checkStateStore,
  loadStateSettings,
  makeReader,
  readExpectedStoreVersion,
} from "./state-store.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

const readTextFile = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/**
 * The check as a function, so the tests stub every outside call: `fetchImpl` stands for the
 * Cloudflare API, `readText` for the files and `expectedVersion` for Alchemy's source. Returns the
 * exit code. `out` and `err` take one line each.
 */
export async function main({
  argv = [],
  env = process.env,
  fetchImpl = fetch,
  readText = readTextFile,
  expectedVersion = readExpectedStoreVersion(),
  out = console.log,
  err = console.error,
  base = root,
} = {}) {
  if (argv.length > 0) {
    err("usage: node tooling/kit/state-check.mjs (no arguments)");
    return 2;
  }
  const settings = loadStateSettings({ root: base, env, readText });
  if (settings.problems.length > 0) {
    out(`state-store: unknown (${settings.problems.join("; ")})`);
    err(
      "Put CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env or the environment (docs/first-deploy.md).",
    );
    return CHECK_EXIT.unknown;
  }
  let result;
  try {
    result = await checkStateStore({
      reader: makeReader({ token: settings.token, fetchImpl }),
      accountId: settings.accountId,
      stateStore: settings.stateStore,
      expectedVersion,
    });
  } catch (error) {
    out(`state-store: unknown (${error instanceof Error ? error.message : "the check failed"})`);
    return CHECK_EXIT.unknown;
  }
  for (const line of checkReport(result)) out(line);
  return checkExitCode(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Defence in depth: anything this process could start sees CI=true, so Alchemy would refuse to
  // create or upgrade a store. The check starts nothing today.
  process.env.CI = "true";
  process.exitCode = await main({ argv: process.argv.slice(2) });
}
