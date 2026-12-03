import { resolve } from "node:path";

/** Absolute path of the repository root, for tests that read files by their repo-relative path. */
export const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
