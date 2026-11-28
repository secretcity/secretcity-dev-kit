/// <reference types="node" />

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { runCommandLine } from "./preview-verify-cli.ts";

// Opt-in: start the template with `vp run dev`, then
//   PREVIEW_VERIFY_SMOKE_URL=http://localhost:5173 vp -C packages/preview-verify test run
const smokeUrl = process.env.PREVIEW_VERIFY_SMOKE_URL;

test.skipIf(smokeUrl === undefined)(
  "verifies the template served by cf dev, with real Chrome",
  async () => {
    const out = mkdtempSync(join(tmpdir(), "preview-verify-smoke-"));
    try {
      const code = await runCommandLine(
        [
          "--url",
          smokeUrl ?? "",
          "--app-dir",
          join(import.meta.dirname, "..", "..", "..", "apps", "web"),
          "--pages",
          "/,/profile",
          "--out",
          out,
        ],
        process.cwd(),
        process.env,
      );
      expect(code).toBe(0);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  180_000,
);
