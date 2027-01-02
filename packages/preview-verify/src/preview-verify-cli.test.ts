/// <reference types="node" />

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { readAppIdentity, runCommandLine } from "./preview-verify-cli.ts";

let folder: string | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

test("readAppIdentity finds app and kind in the nearest service.yaml above the app folder", () => {
  folder = mkdtempSync(join(tmpdir(), "preview-verify-cli-"));
  writeFileSync(join(folder, "service.yaml"), "app: chores\nkind: service\n");
  mkdirSync(join(folder, "apps", "ingest"), { recursive: true });
  expect(readAppIdentity(join(folder, "apps", "ingest"))).toEqual({
    app: "chores",
    kind: "service",
  });
});

test("usage errors exit 2 and print the usage", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect(await runCommandLine([], "/tmp", {})).toBe(2);
  expect(await runCommandLine(["--url", "not a url", "--app-dir", "."], "/tmp", {})).toBe(2);
  expect(error.mock.calls[0]?.[0]).toContain("Usage: preview-verify");
});

test("half a credential exits 2 without echoing it", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const code = await runCommandLine(["--url", "https://x.test", "--app-dir", "."], "/tmp", {
    PREVIEW_VERIFIER_CLIENT_ID: "id-only-value",
  });
  expect(code).toBe(2);
  expect(String(error.mock.calls[0]?.[0])).not.toContain("id-only-value");
});

test("a missing Chrome exits 2 with how to fix it", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const code = await runCommandLine(["--url", "https://x.test", "--app-dir", "."], "/tmp", {
    CHROME_PATH: "/no/such/chrome",
  });
  expect(code).toBe(2);
  expect(String(error.mock.calls[0]?.[0])).toContain("CHROME_PATH /no/such/chrome does not exist");
});

test("an empty --heading is a usage error", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const code = await runCommandLine(
    ["--url", "https://x.test", "--app-dir", ".", "--heading", ""],
    "/tmp",
    {},
  );
  expect(code).toBe(2);
  expect(String(error.mock.calls[0]?.[0])).toContain("--heading must be one non-empty line");
});

test("--heading and --site are accepted and reach the Chrome lookup", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const code = await runCommandLine(
    ["--url", "https://x.test", "--app-dir", ".", "--heading", "UI verification", "--site"],
    "/tmp",
    { CHROME_PATH: "/no/such/chrome" },
  );
  expect(code).toBe(2);
  expect(String(error.mock.calls[0]?.[0])).toContain("CHROME_PATH /no/such/chrome does not exist");
});

test("a non-positive --page-timeout is a usage error", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const code = await runCommandLine(
    ["--url", "https://x.test", "--app-dir", ".", "--page-timeout", "0"],
    "/tmp",
    {},
  );
  expect(code).toBe(2);
  expect(String(error.mock.calls[0]?.[0])).toContain("--page-timeout must be a positive number");
});

test("a service checks the declared health route without Chrome or a redirect", async () => {
  folder = mkdtempSync(join(tmpdir(), "preview-verify-"));
  writeFileSync(join(folder, "service.yaml"), "app: chores\nkind: service\n");
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const get = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ status: "ok" }))
    .mockResolvedValueOnce(Response.redirect("https://elsewhere.test/"));
  const env = { CHROME_PATH: "/no/such/chrome" };
  const args = ["--url", "https://preview.test", "--app-dir", ".", "--health", "/ready", "--json"];
  expect(await runCommandLine(args, folder, env)).toBe(0);
  expect(get).toHaveBeenCalledWith(
    "https://preview.test/ready",
    expect.objectContaining({ redirect: "manual" }),
  );
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({ outcome: "pass", pages: [] });
  expect(await runCommandLine(args, folder, env)).toBe(1);
  expect(get).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(log.mock.calls[1]?.[0]))).toMatchObject({ outcome: "fail", pages: [] });
});

test("an explicit empty page list fails before Chrome starts", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const code = await runCommandLine(
    ["--url", "https://preview.test", "--app-dir", ".", "--site", "--pages", " , "],
    "/tmp",
    { CHROME_PATH: "/no/such/chrome" },
  );
  expect(code).toBe(2);
  expect(String(error.mock.calls[0]?.[0])).toContain("--pages");
});
