/// <reference types="node" />

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");
// A consumer may install the Worker anywhere in its workspace.
const APP_WORKER_MIGRATIONS = fileURLToPath(
  new URL("./migrations/", import.meta.resolve("@secretcity/app-worker/package.json")),
);

/** A throwaway copy of the passing fixture that tests edit to break one rule at a time. */
export interface FixtureProject {
  /** Absolute repo root of the copy. */
  readonly root: string;
  /** Absolute app directory (`apps/web`) of the copy. */
  readonly appDirectory: string;
  /** Replaces text in a repo-relative file; throws when the text is not there. */
  replaceInFile(path: string, from: string | RegExp, to: string): void;
  /** Writes (or overwrites) a repo-relative file. */
  writeFile(path: string, contents: string): void;
  /** Deletes a repo-relative file. */
  removeFile(path: string): void;
  /** Deletes the whole copy. */
  dispose(): void;
}

/** Which passing fixture to copy: a web app (`apps/web`) or a headless service (`apps/ingest`). */
export type FixtureKind = "passing-web" | "passing-service";

const FIXTURE_APP_DIRECTORIES: Readonly<Record<FixtureKind, string>> = {
  "passing-web": "apps/web",
  "passing-service": "apps/ingest",
};

/**
 * Copies a passing fixture (the web app by default), adds the real baseline migrations where the
 * fixture has a directory, and returns an editable handle.
 */
export function createFixtureProject(kind: FixtureKind = "passing-web"): FixtureProject {
  const root = mkdtempSync(join(tmpdir(), "baseline-check-"));
  cpSync(join(FIXTURES, kind), root, { recursive: true });
  const migrationTargets =
    kind === "passing-web"
      ? ["migrations", "packages/app-worker/migrations"]
      : ["packages/app-worker/migrations"];
  for (const target of migrationTargets) {
    cpSync(APP_WORKER_MIGRATIONS, join(root, target), { recursive: true });
  }
  const absolute = (path: string) => join(root, path);
  return {
    root,
    appDirectory: absolute(FIXTURE_APP_DIRECTORIES[kind]),
    replaceInFile(path, from, to) {
      const before = readFileSync(absolute(path), "utf8");
      const after = before.replace(from, to);
      if (after === before) throw new Error(`Fixture edit matched nothing in ${path}.`);
      writeFileSync(absolute(path), after);
    },
    writeFile(path, contents) {
      mkdirSync(dirname(absolute(path)), { recursive: true });
      writeFileSync(absolute(path), contents);
    },
    removeFile(path) {
      if (existsSync(absolute(path))) rmSync(absolute(path));
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
