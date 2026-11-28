import { resolveConfig } from "vite-plus";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const workerSource = (name: string) =>
  fileURLToPath(new URL(`../../../packages/app-worker/src/${name}`, import.meta.url));

describe("dev server file access", () => {
  it("lets the Worker load the files cloudflare.config.ts imports, and still denies the config", async () => {
    // `mode: "development"` adds the Cloudflare plugin, which `vp test` leaves out.
    const config = await resolveConfig({ root: appRoot, mode: "development" }, "serve");
    const deny = config.server.fs.deny;
    // access.ts is imported by cloudflare.config.ts (through app-roles-binding) and by the Worker.
    expect(deny).not.toContain(workerSource("access.ts"));
    expect(deny).not.toContain(workerSource("app-roles.ts"));
    expect(deny).toContain(fileURLToPath(new URL("../cloudflare.config.ts", import.meta.url)));
    expect(deny).toContain(".dev.vars");
  });
});
