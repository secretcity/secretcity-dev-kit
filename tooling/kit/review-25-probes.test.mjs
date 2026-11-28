// Review probes for PR #25: the generator that writes frame-src.
import { expect, test } from "vite-plus/test";
import { applyFrameSource, readFrameSettings } from "./sync-frame-settings.mjs";

const headers = (policy) => `/*\n  Content-Security-Policy: ${policy}\n`;
const BASE =
  "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'";

test("positive control: with no dock origin a lower-case frame-src * is removed", () => {
  expect(applyFrameSource(headers(`${BASE}; frame-src *`), "")).not.toContain("frame-src");
});

test("with no dock origin an upper-case FRAME-SRC * is removed too", () => {
  expect(applyFrameSource(headers(`${BASE}; FRAME-SRC *`), "").toLowerCase()).not.toContain(
    "frame-src",
  );
});

test("with a dock origin, a second frame-src later in the policy does not survive", () => {
  const out = applyFrameSource(headers(`${BASE}; FRAME-SRC *`), "https://os.example.test");
  expect(out.match(/frame-src/gi)?.length).toBe(1);
});

test("a production service.yaml cannot point the dock at plain-http localhost", () => {
  const yaml = 'app: demo\nframe:\n  dockOrigin: "http://localhost:8787"\n';
  expect(() => readFrameSettings(yaml)).toThrow();
});
