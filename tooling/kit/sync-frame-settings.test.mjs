import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import {
  applyFrameSource,
  isOneOrigin,
  readFrameSettings,
  renderAssistantSettingModule,
  renderFrameSettingsModule,
} from "./sync-frame-settings.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const BASELINE_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";
const headers = (policy) =>
  `# comment\n/*\n  Content-Security-Policy: ${policy}\n  X-Content-Type-Options: nosniff\n`;

test("the kit's own files match its service.yaml", () => {
  const settings = readFrameSettings(read("service.yaml"));
  expect(read("apps/web/src/frame-settings.ts")).toBe(renderFrameSettingsModule(settings));
  expect(read("apps/web/src/assistant-setting.ts")).toBe(renderAssistantSettingModule(settings));
  expect(applyFrameSource(read("apps/web/public/_headers"), settings.dockOrigin)).toBe(
    read("apps/web/public/_headers"),
  );
});

test("the kit ships with no dock origin, and its policy is the baseline policy unchanged", () => {
  if (existsSync(new URL("../../kit-app.json", import.meta.url))) {
    // A configured copy may add one frame origin. The rest of the baseline must still match.
    expect(applyFrameSource(read("apps/web/public/_headers"), "")).toContain(
      `Content-Security-Policy: ${BASELINE_POLICY}\n`,
    );
    return;
  }
  const appId = /^app: (.+)$/m.exec(read("service.yaml"))?.[1]?.trim();
  expect(readFrameSettings(read("service.yaml"))).toEqual({
    appId,
    atlasUrl: "",
    dockOrigin: "",
    assistantEnabled: null,
  });
  expect(read("apps/web/public/_headers")).toContain(
    `Content-Security-Policy: ${BASELINE_POLICY}\n`,
  );
  expect(read("apps/web/public/_headers")).not.toContain("frame-src");
});

test("an absent frame block is the same as an empty one", () => {
  expect(readFrameSettings("app: demo\n")).toEqual({
    appId: "demo",
    atlasUrl: "",
    dockOrigin: "",
    assistantEnabled: null,
  });
  expect(
    readFrameSettings(
      'app: demo\nframe:\n  dockOrigin: ""\n  atlasUrl: https://atlas.example.test/\n',
    ),
  ).toEqual({
    appId: "demo",
    atlasUrl: "https://atlas.example.test",
    dockOrigin: "",
    assistantEnabled: null,
  });
});

test("the dock origin must be one origin", () => {
  expect(isOneOrigin("https://os.example.test")).toBe(true);
  expect(isOneOrigin("https://os.example.test:8443")).toBe(true);
  for (const refused of [
    "https://os.example.test/",
    "https://os.example.test/chat",
    "https://*.example.test",
    "http://os.example.test",
    "http://localhost:8787",
    "http://127.0.0.1:8787",
    "https://localhost",
    "https://user:pass@os.example.test",
    "os.example.test",
    "*",
    "https:",
  ]) {
    expect(isOneOrigin(refused), refused).toBe(false);
    expect(
      () => readFrameSettings(`app: demo\nframe:\n  dockOrigin: "${refused}"\n`),
      refused,
    ).toThrow("is not one origin");
  }
});

test("with no dock origin the policy is unchanged", () => {
  expect(applyFrameSource(headers(BASELINE_POLICY), "")).toBe(headers(BASELINE_POLICY));
});

test("with a dock origin the policy gains frame-src for exactly that origin, and nothing else changes", () => {
  const result = applyFrameSource(headers(BASELINE_POLICY), "https://os.example.test");
  expect(result).toBe(
    headers(
      BASELINE_POLICY.replace(
        "connect-src 'self';",
        "connect-src 'self'; frame-src https://os.example.test;",
      ),
    ),
  );
  expect(result.match(/frame-src/g)).toHaveLength(1);
  // Setting it twice changes nothing, and another origin replaces the first: there is only one.
  expect(applyFrameSource(result, "https://os.example.test")).toBe(result);
  expect(applyFrameSource(result, "https://chat.example.test")).toBe(
    result.replace("https://os.example.test", "https://chat.example.test"),
  );
});

test("clearing the setting takes the frame source out again", () => {
  const set = applyFrameSource(headers(BASELINE_POLICY), "https://os.example.test");
  expect(applyFrameSource(set, "")).toBe(headers(BASELINE_POLICY));
});

test("an app that frames its own pages keeps 'self', before the dock origin", () => {
  const own = headers(
    BASELINE_POLICY.replace("connect-src 'self';", "connect-src 'self'; frame-src 'self';"),
  );
  expect(applyFrameSource(own, "")).toBe(own);
  expect(applyFrameSource(own, "https://os.example.test")).toContain(
    "frame-src 'self' https://os.example.test;",
  );
});

test("directive names are read as a browser reads them: no frame-src or child-src survives in any case", () => {
  const wide = headers(
    BASELINE_POLICY.replace("connect-src 'self';", "connect-src 'self'; Frame-Src *; CHILD-SRC *;"),
  );
  expect(applyFrameSource(wide, "")).toBe(headers(BASELINE_POLICY));
  const set = applyFrameSource(wide, "https://os.example.test");
  expect(set.match(/frame-src/gi)).toHaveLength(1);
  expect(set).not.toMatch(/child-src/i);
  expect(set).toContain("frame-src https://os.example.test;");
  // 'self' is kept only from the first frame-src, the one a browser enforces.
  const later = headers(
    BASELINE_POLICY.replace(
      "connect-src 'self';",
      "connect-src 'self'; frame-src *; FRAME-SRC 'self';",
    ),
  );
  expect(applyFrameSource(later, "")).toBe(headers(BASELINE_POLICY));
});

test("a headers file with no policy is refused", () => {
  expect(() => applyFrameSource("/*\n  X-Content-Type-Options: nosniff\n", "")).toThrow(
    "no Content-Security-Policy",
  );
});

test("the settings module carries the three settings as written", () => {
  const module = renderFrameSettingsModule({
    appId: "ops",
    atlasUrl: "https://atlas.example.test",
    dockOrigin: "https://os.example.test",
  });
  expect(module).toContain('appId: "ops",');
  expect(module).toContain('atlasUrl: "https://atlas.example.test",');
  expect(module).toContain('dockOrigin: "https://os.example.test",');
  expect(module).toContain('import type { FrameSettings } from "@secretcity/ui";');
});

test("frame.assistant gives the panel's origin and its lock in code", () => {
  expect(
    readFrameSettings(
      "app: demo\nframe:\n  assistant:\n    origin: https://assistant.example.test\n    enabled: false\n",
    ),
  ).toEqual({
    appId: "demo",
    atlasUrl: "",
    dockOrigin: "https://assistant.example.test",
    assistantEnabled: false,
  });
  expect(readFrameSettings('app: demo\nframe:\n  assistant:\n    origin: ""\n')).toMatchObject({
    dockOrigin: "",
    assistantEnabled: null,
  });
  expect(() =>
    readFrameSettings('app: demo\nframe:\n  assistant:\n    origin: ""\n    enabled: "yes"\n'),
  ).toThrow(/enabled must be true, false or left out/);
  expect(() =>
    readFrameSettings("app: demo\nframe:\n  assistant:\n    origin: http://localhost:8787\n"),
  ).toThrow(/frame.assistant.origin/);
  expect(() =>
    readFrameSettings('app: demo\nframe:\n  dockOrigin: ""\n  assistant:\n    origin: ""\n'),
  ).toThrow(/both assistant and dockOrigin/);
});

test("the assistant setting module carries the lock: null, true or false", () => {
  const base = { appId: "demo", atlasUrl: "", dockOrigin: "" };
  expect(renderAssistantSettingModule({ ...base, assistantEnabled: null })).toContain(
    "export const ASSISTANT_ENABLED_IN_CODE: boolean | null = null;",
  );
  expect(renderAssistantSettingModule({ ...base, assistantEnabled: false })).toContain(
    "export const ASSISTANT_ENABLED_IN_CODE: boolean | null = false;",
  );
  expect(renderAssistantSettingModule({ ...base, assistantEnabled: true })).toContain(
    "export const ASSISTANT_ENABLED_IN_CODE: boolean | null = true;",
  );
});
