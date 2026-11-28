// Applies the app's D1 migrations to the local simulation `cf dev` uses.
//   vp run infra:dev:migrate
//
// `cf d1 migrations apply` takes a database id, not a binding, and `cf dev` keys its local database
// by the id in cloudflare.config.ts, so the ids come from the config rather than a second copy here.
//
// `cf dev` persists local state to `<app>/.cloudflare/state`, while `cf d1 ... --local` without
// `--persist-to` writes elsewhere, so the migrations would never reach the database the app reads.
// The script passes the same directory explicitly.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const appFolder = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const MIGRATIONS_FROM_APP = "../../migrations";

/** Where `cf dev` keeps local D1, KV and R2 state, relative to the app folder. */
export const LOCAL_STATE_FROM_APP = ".cloudflare/state";

/** The `cf d1 migrations apply` arguments that migrate one database in the state `cf dev` reads. */
export function migrateArguments(databaseId) {
  return [
    "exec",
    "cf",
    "d1",
    "migrations",
    "apply",
    databaseId,
    "--local",
    "--persist-to",
    LOCAL_STATE_FROM_APP,
    "--dir",
    MIGRATIONS_FROM_APP,
  ];
}

/** The D1 database ids the Worker binds in a resolved configuration, without repeats. */
export function listDatabaseIds(resolvedConfig) {
  const env = resolvedConfig?.worker?.env ?? {};
  const ids = Object.values(env)
    .filter((binding) => binding?.type === "d1" && typeof binding.id === "string")
    .map((binding) => binding.id);
  return [...new Set(ids)];
}

async function run() {
  const module = await import(new URL("cloudflare.config.ts", `file://${appFolder}`).href);
  const config =
    typeof module.default === "function"
      ? await module.default({ mode: "development", isPreview: false })
      : module.default;
  for (const databaseId of listDatabaseIds(config)) {
    execFileSync("pnpm", migrateArguments(databaseId), { cwd: appFolder, stdio: "inherit" });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await run();
