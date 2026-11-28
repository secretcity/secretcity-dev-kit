import { expect, test } from "vite-plus/test";
import { findChromeExecutable } from "./find-chrome.ts";

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test("CHROME_PATH wins when it exists and is an error when it does not", () => {
  const exists = (path: string) => path === "/opt/chrome";
  expect(
    findChromeExecutable({ env: { CHROME_PATH: "/opt/chrome" }, platform: "linux", exists }),
  ).toBe("/opt/chrome");
  expect(() =>
    findChromeExecutable({ env: { CHROME_PATH: "/nope" }, platform: "linux", exists }),
  ).toThrow(/CHROME_PATH \/nope does not exist/);
});

test("falls back to the platform's usual install", () => {
  expect(
    findChromeExecutable({ env: {}, platform: "darwin", exists: (path) => path === MAC_CHROME }),
  ).toBe(MAC_CHROME);
  expect(() => findChromeExecutable({ env: {}, platform: "darwin", exists: () => false })).toThrow(
    /set CHROME_PATH/,
  );
});
