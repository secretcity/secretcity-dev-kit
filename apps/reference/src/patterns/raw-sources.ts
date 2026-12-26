/**
 * The text of every file the Code view and the do and don't examples can show, read with `?raw`
 * imports. Each loader fetches its file when first called, so a page costs only what it opens.
 */
const THIS_FOLDER = ["apps", "reference", "src", "patterns"];

/** `../routes/a.tsx` as Vite writes a glob key, relative to this folder, to `apps/reference/src/routes/a.tsx`. */
function repositoryPathOf(globKey: string): string {
  const segments = [...THIS_FOLDER];
  for (const part of globKey.split("/")) {
    if (part === "..") segments.pop();
    else if (part !== ".") segments.push(part);
  }
  return segments.join("/");
}

const GLOBBED = import.meta.glob(
  [
    "../../../../apps/reference/src/routes/*.tsx",
    "../../../../apps/reference/src/pages/*.tsx",
    "../../../../apps/reference/src/pages/*.css",
    "!../../../../apps/reference/src/pages/*.test.tsx",
    "../../../../packages/baseline-check/fixtures/patterns/*",
  ],
  { query: "?raw", import: "default" },
) as Record<string, () => Promise<string>>;

const LOADERS = new Map(
  Object.entries(GLOBBED).map(([key, loader]) => [repositoryPathOf(key), loader]),
);

/** Loader for a repo-relative path, or `undefined` when that file is not one the site can show. */
export function rawSourceLoader(repositoryPath: string): (() => Promise<string>) | undefined {
  return LOADERS.get(repositoryPath);
}

/** The text of a repo-relative file. Throws when the site has no loader for it. */
export function loadRawSource(repositoryPath: string): Promise<string> {
  const loader = rawSourceLoader(repositoryPath);
  if (loader === undefined) {
    return Promise.reject(new Error(`No raw source is bundled for ${repositoryPath}.`));
  }
  return loader();
}
