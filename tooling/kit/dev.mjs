// `vp run dev`: the app on a local URL, with local emulation of D1 and every other binding.
//
// It starts `alchemy dev` only through `alchemyInvocation("dev")` (state-store.mjs), which gives
// the process no Cloudflare credentials, no `.env`, the `local` stage and, through the stack
// (alchemy.run.ts), Alchemy's local state under `.alchemy/`. It never reads an account or the
// remote state store, so it works on a clean copy with nothing set up. D1 migrations from
// `migrations/` are applied to the local database by Alchemy itself.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { alchemyInvocation } from "./state-store.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const invocation = alchemyInvocation("dev", { env: process.env });
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: root,
    env: invocation.env,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}
