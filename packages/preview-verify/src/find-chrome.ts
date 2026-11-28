/** Where `findChromeExecutable` looks, injectable for tests. */
export interface ChromeLookup {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: string;
  readonly exists: (path: string) => boolean;
}

const CHROME_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ],
};

/**
 * Finds a local Chrome: `CHROME_PATH` when set (it must exist), else the platform's usual
 * install. Throws a message that says how to point at one.
 */
export function findChromeExecutable(lookup: ChromeLookup): string {
  const configured = lookup.env.CHROME_PATH?.trim();
  if (configured) {
    if (lookup.exists(configured)) return configured;
    throw new Error(`preview-verify: CHROME_PATH ${configured} does not exist.`);
  }
  const found = (CHROME_CANDIDATES[lookup.platform] ?? []).find((path) => lookup.exists(path));
  if (found) return found;
  throw new Error(
    "preview-verify: no Chrome found. Install Google Chrome or set CHROME_PATH to a Chrome or Chromium executable.",
  );
}
