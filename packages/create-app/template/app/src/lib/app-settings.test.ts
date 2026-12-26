import { APP_NAME } from "../brand.ts";
import { expect, test } from "vite-plus/test";
import { ASSISTANT_ENABLED_IN_CODE } from "../assistant-setting.ts";
import {
  DEFAULT_APP_COLOR_MODE,
  DEFAULT_APP_SETTINGS,
  DEFAULT_ASSISTANT_ENABLED,
  initialAssistantSetting,
  parseAppColorMode,
  parseAppSettings,
  parseAssistantSetting,
  parseAssistantSwitchRequest,
  resolveAssistantSetting,
} from "./app-settings.ts";

test("app settings accept secretcity and Kumo themes with a same-origin logo path", () => {
  for (const themePreset of ["secretcity", "kumo"] as const) {
    expect(
      parseAppSettings({
        applicationTitle: "secretcity.dev",
        applicationLogoUrl: "/brand/logo.svg",
        themePreset,
      }),
    ).toEqual({
      ok: true,
      value: {
        applicationTitle: "secretcity.dev",
        applicationLogoUrl: "/brand/logo.svg",
        themePreset,
      },
    });
  }
});

test("app settings reject invalid titles, remote logos, and retired or unsupported themes", () => {
  expect(
    parseAppSettings({
      applicationTitle: " ",
      applicationLogoUrl: "",
      themePreset: "secretcity",
    }),
  ).toEqual({ ok: false, reason: "invalid-title" });
  expect(
    parseAppSettings({
      applicationTitle: "secretcity.dev",
      applicationLogoUrl: "https://tracking.example/logo.svg",
      themePreset: "secretcity",
    }),
  ).toEqual({ ok: false, reason: "invalid-logo-url" });
  for (const themePreset of ["fedramp", "custom-css"]) {
    expect(
      parseAppSettings({
        applicationTitle: "secretcity.dev",
        applicationLogoUrl: "",
        themePreset,
      }),
    ).toEqual({ ok: false, reason: "invalid-theme" });
  }
});

test("color-mode parsing accepts only system, light, or dark", () => {
  expect(parseAppColorMode("dark")).toBe("dark");
  expect(parseAppColorMode("automatic")).toBeUndefined();
});

test("app branding defaults to the generated app name with the secretcity theme", () => {
  expect(DEFAULT_APP_SETTINGS).toEqual({
    applicationTitle: APP_NAME,
    applicationLogoUrl: "",
    themePreset: "secretcity",
  });
  expect(DEFAULT_APP_COLOR_MODE).toBe("system");
});

test("the assistant panel follows code first, then the admin switch, then the default (on)", () => {
  expect(resolveAssistantSetting(null, null)).toEqual({ enabled: true, source: "default" });
  expect(DEFAULT_ASSISTANT_ENABLED).toBe(true);
  expect(resolveAssistantSetting(null, false)).toEqual({ enabled: false, source: "admin" });
  expect(resolveAssistantSetting(null, true)).toEqual({ enabled: true, source: "admin" });
  // Code locks it: whatever the admin stored, code wins.
  expect(resolveAssistantSetting(false, true)).toEqual({ enabled: false, source: "code" });
  expect(resolveAssistantSetting(true, false)).toEqual({ enabled: true, source: "code" });
  expect(initialAssistantSetting(null)).toEqual({ enabled: true, source: "default" });
  expect(initialAssistantSetting(false)).toEqual({ enabled: false, source: "code" });
});

test("the assistant setting from the Worker is parsed strictly", () => {
  expect(parseAssistantSetting({ enabled: false, source: "admin" })).toEqual({
    ok: true,
    value: { enabled: false, source: "admin" },
  });
  expect(parseAssistantSetting({ enabled: true, source: "code" })).toMatchObject({ ok: true });
  expect(parseAssistantSetting(null)).toEqual({ ok: false, reason: "not-an-object" });
  expect(parseAssistantSetting([])).toEqual({ ok: false, reason: "not-an-object" });
  expect(parseAssistantSetting({ enabled: "true", source: "admin" })).toEqual({
    ok: false,
    reason: "invalid-enabled",
  });
  expect(parseAssistantSetting({ enabled: true, source: "someone" })).toEqual({
    ok: false,
    reason: "invalid-source",
  });
});

test("an admin's switch request is exactly { enabled: boolean }", () => {
  expect(parseAssistantSwitchRequest({ enabled: true })).toBe(true);
  expect(parseAssistantSwitchRequest({ enabled: false })).toBe(false);
  expect(parseAssistantSwitchRequest({ enabled: 1 })).toBeUndefined();
  expect(parseAssistantSwitchRequest({ enabled: true, source: "code" })).toBeUndefined();
  expect(parseAssistantSwitchRequest({})).toBeUndefined();
  expect(parseAssistantSwitchRequest("true")).toBeUndefined();
});

test("the configured assistant starts at the code lock or the default", () => {
  expect(initialAssistantSetting(ASSISTANT_ENABLED_IN_CODE)).toEqual(
    ASSISTANT_ENABLED_IN_CODE === null
      ? { enabled: true, source: "default" }
      : { enabled: ASSISTANT_ENABLED_IN_CODE, source: "code" },
  );
});
