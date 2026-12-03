// Where the clone lives (clone-folder.mjs) and what the checkout's tools may not do.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vite-plus/test";
import {
  ancestorModulesProblem,
  cloneParentFolder,
  makeCloneFolder,
  withoutNodeModulesBin,
} from "./clone-folder.mjs";
import { Stop } from "./infra-guard.mjs";

const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
// Where the temporary folder is has to have no node_modules above it, or the code under test would
// (rightly) refuse; a checkout kept under a folder that has one falls back to /tmp.
const base = ancestorModulesProblem(join(tmpdir(), "x", "y")) === undefined ? tmpdir() : "/tmp";
const folder = () => {
  const made = mkdtempSync(join(base, "clone-folder-"));
  roots.push(made);
  return made;
};

describe("the parent folder", () => {
  test("is secretcity-kit under XDG_CACHE_HOME, else under ~/.cache", () => {
    expect(cloneParentFolder({ env: { XDG_CACHE_HOME: "/x/cache" }, home: "/home/a" })).toBe(
      "/x/cache/secretcity-kit",
    );
    expect(cloneParentFolder({ env: {}, home: "/home/a" })).toBe("/home/a/.cache/secretcity-kit");
    expect(cloneParentFolder({ env: { XDG_CACHE_HOME: "relative" }, home: "/home/a" })).toBe(
      "/home/a/.cache/secretcity-kit",
    );
  });

  test("is made with mode 700 and holds the new clone folder", () => {
    const cache = folder();
    const made = makeCloneFolder({ env: { XDG_CACHE_HOME: cache } });
    expect(made.startsWith(join(cache, "secretcity-kit", "kit-infra-"))).toBe(true);
    expect(existsSync(made)).toBe(true);
    expect((await_mode(join(cache, "secretcity-kit")) & 0o777).toString(8)).toBe("700");
  });

  test("a folder open to other users is refused, naming chmod 700", () => {
    const cache = folder();
    mkdirSync(join(cache, "secretcity-kit"));
    chmodSync(join(cache, "secretcity-kit"), 0o755);
    expect(() => makeCloneFolder({ env: { XDG_CACHE_HOME: cache } })).toThrow(/chmod 700/);
  });

  test("a folder of another user, and a link, are refused", () => {
    const cache = folder();
    expect(() =>
      makeCloneFolder({ env: { XDG_CACHE_HOME: cache }, uid: (process.getuid?.() ?? 0) + 1 }),
    ).toThrow(/another user/);
    const cache2 = folder();
    const elsewhere = folder();
    symlinkSync(elsewhere, join(cache2, "secretcity-kit"));
    expect(() => makeCloneFolder({ env: { XDG_CACHE_HOME: cache2 } })).toThrow(Stop);
  });
});

describe("a node_modules above the clone", () => {
  test("is refused, naming the folder", () => {
    const cache = folder();
    mkdirSync(join(cache, "node_modules"));
    expect(() => makeCloneFolder({ env: { XDG_CACHE_HOME: cache } })).toThrow(
      /node_modules is in or above/,
    );
    expect(ancestorModulesProblem("/a/b/c", (path) => path === "/a/node_modules")).toMatch(
      /\/a\/node_modules is in or above/,
    );
  });

  test("none above is accepted", () => {
    expect(ancestorModulesProblem("/a/b/c", () => false)).toBeUndefined();
  });
});

describe("the checkout's tools", () => {
  test("every node_modules/.bin entry leaves PATH", () => {
    expect(
      withoutNodeModulesBin("/repo/node_modules/.bin:/usr/bin:/x/node_modules/.bin/:/bin::"),
    ).toBe("/usr/bin:/bin");
    expect(withoutNodeModulesBin(undefined)).toBe("");
  });
});

import { statSync } from "node:fs";
function await_mode(path) {
  return statSync(path).mode;
}
