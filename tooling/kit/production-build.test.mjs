// The Worker Alchemy uploads has no local identity (decision 0003, section 1). This drives Alchemy's
// own build, `runViteBuildChild` from @alchemy.run/cloudflare, the function `Cloudflare.Website.Vite`
// calls, and does not set NODE_ENV: Alchemy sets it to production in its build child, which is what
// makes the Worker's `import.meta.env.DEV` false. A development build signs every request in as a
// local admin, so the bundle is checked for it. (stack-state-and-dev.test.mjs builds the Worker
// itself in both modes, as a control.) Needs no account or network.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import { runViteBuildChild } from "@alchemy.run/cloudflare/Workers/ViteChild";
import * as Effect from "effect/Effect";
import { describe, expect, test } from "vite-plus/test";

const appFolder = fileURLToPath(new URL("../../apps/web", import.meta.url));

describe("the Worker as Alchemy builds it", () => {
  test("has allowLocalIdentity false, with NODE_ENV left to Alchemy", async () => {
    // The test process is in test mode; Alchemy's build child must override it, and nothing here does.
    expect(process.env.NODE_ENV).not.toBe("production");
    const compatibility = /compatibility:\s*\{\s*date:\s*"([^"]+)"/.exec(
      readFileSync(new URL("../../alchemy.run.ts", import.meta.url), "utf8"),
    );
    const result = await Effect.runPromise(
      runViteBuildChild(
        {
          rootDir: appFolder,
          env: {},
          main: "worker/index.ts",
          compatibilityDate: compatibility?.[1],
          compatibilityFlags: undefined,
          viteEnvironments: undefined,
        },
        () => Effect.void,
      ).pipe(Effect.provide(PlatformServices)),
    );
    const files = result.serverBundle?.files ?? [];
    expect(files.length).toBeGreaterThan(0);
    const bundle = files.map((file) => Buffer.from(file.content).toString("utf8")).join("\n");
    expect(bundle).toMatch(/allowLocalIdentity:\s*(?:false|!1)/);
    expect(bundle).not.toMatch(/allowLocalIdentity:\s*(?:true|!0)/);
  }, 180_000);
});
