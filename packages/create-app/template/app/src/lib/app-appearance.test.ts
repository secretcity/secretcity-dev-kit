import { expect, test } from "vite-plus/test";
import { DEFAULT_APP_SETTINGS } from "./app-settings.ts";
import { resolveAppAppearance } from "./app-appearance.ts";

test("explicit color modes override the system preference", () => {
  expect(resolveAppAppearance(DEFAULT_APP_SETTINGS, "light", true)).toEqual({
    themePreset: "secretcity",
    colorMode: "light",
  });
  expect(resolveAppAppearance(DEFAULT_APP_SETTINGS, "dark", false)).toEqual({
    themePreset: "secretcity",
    colorMode: "dark",
  });
});

test("system color mode follows the system preference", () => {
  expect(resolveAppAppearance(DEFAULT_APP_SETTINGS, "system", true).colorMode).toBe("dark");
  expect(resolveAppAppearance(DEFAULT_APP_SETTINGS, "system", false).colorMode).toBe("light");
});

test("appearance resolution preserves the Kumo secondary theme", () => {
  expect(
    resolveAppAppearance({ ...DEFAULT_APP_SETTINGS, themePreset: "kumo" }, "light", true),
  ).toEqual({
    themePreset: "kumo",
    colorMode: "light",
  });
});
