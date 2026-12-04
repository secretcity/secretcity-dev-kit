import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  BaselineProject,
  ProjectFile,
  ServiceManifestFields,
  WorkerConfigSnapshot,
} from "./baseline-check-types.ts";
import { type StackEvaluation, evaluateStack, readLegacyWranglerConfig } from "./worker-config.ts";

const SKIPPED_DIRECTORIES = new Set([
  ".claude",
  ".git",
  ".wrangler",
  ".alchemy",
  ".cloudflare",
  "coverage",
  "dist",
  "node_modules",
]);
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".css", ".html"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toSlashes(path: string): string {
  return path.split(sep).join("/");
}

function walkFiles(directory: string, accept: (name: string) => boolean): string[] {
  if (!existsSync(directory)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) found.push(...walkFiles(entryPath, accept));
    } else if (entry.isFile() && accept(entry.name)) {
      found.push(entryPath);
    }
  }
  return found;
}

function isTestFile(name: string): boolean {
  return /\.(test|spec)\.[cm]?[tj]sx?$/.test(name) || name.endsWith(".d.ts");
}

/** Finds the nearest directory at or above `start` that holds a `service.yaml`. */
function findConfigRoot(start: string, ceiling: string): string {
  let current = start;
  while (true) {
    if (existsSync(join(current, "service.yaml"))) return current;
    if (current === ceiling || dirname(current) === current) return start;
    current = dirname(current);
  }
}

function findRepoRoot(start: string): string {
  let current = start;
  while (true) {
    if (existsSync(join(current, ".git")) || existsSync(join(current, "pnpm-workspace.yaml"))) {
      return current;
    }
    if (dirname(current) === current) return start;
    current = dirname(current);
  }
}

interface LoadWorkerConfigInput {
  readonly configRoot: string;
  /** `cloudflare.configPath` from service.yaml, when set. */
  readonly configuredPath: string | undefined;
  readonly readFile: (repoRelativePath: string) => string | undefined;
  readonly relativePath: (absolutePath: string) => string;
  readonly evaluate: (stackFile: string) => StackEvaluation;
}

/**
 * Finds the Worker: the Alchemy stack (`alchemy.run.ts`, evaluated for production and a Preview),
 * else the files of an app that has not moved yet (a `cloudflare.config.ts` or `wrangler.jsonc`,
 * which BL-701 fails), else missing.
 */
function loadWorkerConfig(input: LoadWorkerConfigInput): WorkerConfigSnapshot {
  const { configRoot, configuredPath, readFile, relativePath, evaluate } = input;
  const configuredAbsolute = configuredPath ? join(configRoot, configuredPath) : undefined;
  const stackFile = [configuredAbsolute, join(configRoot, "alchemy.run.ts")].find(
    (candidate): candidate is string =>
      candidate !== undefined &&
      candidate.endsWith(".ts") &&
      !candidate.endsWith("cloudflare.config.ts") &&
      readFile(relativePath(candidate)) !== undefined,
  );
  if (stackFile) {
    const path = relativePath(stackFile);
    const text = readFile(path);
    const evaluation = evaluate(stackFile);
    if (!evaluation.ok) {
      return { path, source: "alchemy.run.ts", text, data: undefined, loadError: evaluation.error };
    }
    return {
      path,
      source: "alchemy.run.ts",
      text,
      data: {
        ...evaluation.production,
        previews: evaluation.preview,
        // Every evaluated Preview, by stage: each name must carry its own stage (BL-704).
        previewStages: { "pr-1": evaluation.preview, "pr-2": evaluation.previewSecond },
      },
    };
  }
  const oldConfig = [
    configuredAbsolute,
    join(configRoot, "cloudflare.config.ts"),
    join(configRoot, "apps", "web", "cloudflare.config.ts"),
  ].find(
    (candidate): candidate is string =>
      candidate !== undefined &&
      candidate.endsWith("cloudflare.config.ts") &&
      readFile(relativePath(candidate)) !== undefined,
  );
  if (oldConfig) {
    const path = relativePath(oldConfig);
    return { path, source: "cloudflare.config.ts", text: readFile(path), data: undefined };
  }
  const legacyAbsolute = [configuredAbsolute, join(configRoot, "wrangler.jsonc")].find(
    (candidate) =>
      candidate !== undefined &&
      candidate.endsWith(".jsonc") &&
      readFile(relativePath(candidate)) !== undefined,
  );
  if (legacyAbsolute) {
    const path = relativePath(legacyAbsolute);
    const text = readFile(path);
    return {
      path,
      source: "wrangler.jsonc",
      text,
      data: text === undefined ? undefined : readLegacyWranglerConfig(text),
    };
  }
  return {
    path: relativePath(join(configRoot, "alchemy.run.ts")),
    source: "missing",
    text: undefined,
    data: undefined,
  };
}

/** Options for {@link loadBaselineProject}. */
export interface LoadBaselineProjectOptions {
  readonly appDirectory: string;
  /** Overrides the repository root that is otherwise found by walking up from the app. */
  readonly repoRoot?: string;
  readonly now?: Date;
  /**
   * Evaluates `alchemy.run.ts` for production and a Preview. Defaults to {@link evaluateStack},
   * which runs it in a child Node process; tests that check many copies of the same stack pass a
   * memoised one.
   */
  readonly evaluateStack?: (stackFile: string) => StackEvaluation;
}

/** Reads the app's files into a {@link BaselineProject}; never throws for missing files. */
export function loadBaselineProject(options: LoadBaselineProjectOptions): BaselineProject {
  const appDir = resolve(options.appDirectory);
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : findRepoRoot(appDir);
  const configRoot = findConfigRoot(appDir, repoRoot);
  const relativePath = (absolutePath: string) => toSlashes(relative(repoRoot, absolutePath));
  const readFile = (repoRelativePath: string): string | undefined => {
    const absolutePath = join(repoRoot, repoRelativePath);
    return existsSync(absolutePath) && statSync(absolutePath).isFile()
      ? readFileSync(absolutePath, "utf8")
      : undefined;
  };

  const serviceYamlPath = join(configRoot, "service.yaml");
  const serviceYamlText = readFile(relativePath(serviceYamlPath));
  let serviceData: ServiceManifestFields | undefined;
  if (serviceYamlText !== undefined) {
    try {
      const parsed: unknown = parseYaml(serviceYamlText, { uniqueKeys: true });
      serviceData = isRecord(parsed) ? (parsed as ServiceManifestFields) : undefined;
    } catch {
      serviceData = undefined;
    }
  }
  const workerConfig = loadWorkerConfig({
    configRoot,
    configuredPath:
      serviceData?.cloudflare && typeof serviceData.cloudflare.configPath === "string"
        ? serviceData.cloudflare.configPath
        : undefined,
    readFile,
    relativePath,
    evaluate: options.evaluateStack ?? evaluateStack,
  });

  const main = typeof workerConfig.data?.main === "string" ? workerConfig.data.main : undefined;
  const workerDirectory = main ? dirname(resolve(configRoot, main)) : join(appDir, "worker");
  const toProjectFiles = (paths: readonly string[]): ProjectFile[] =>
    paths.map((path) => ({ path: relativePath(path), text: readFileSync(path, "utf8") }));
  const workerFiles = toProjectFiles(
    walkFiles(workerDirectory, (name) => /\.tsx?$/.test(name) && !isTestFile(name)),
  );
  const uiFiles = toProjectFiles(
    walkFiles(
      join(appDir, "src"),
      (name) =>
        SOURCE_EXTENSIONS.some((extension) => name.endsWith(extension)) && !isTestFile(name),
    ),
  );
  const kind = serviceData?.kind === "service" ? "service" : "web";

  return {
    appDir,
    configRoot,
    repoRoot,
    now: options.now ?? new Date(),
    serviceYaml: { path: relativePath(serviceYamlPath), text: serviceYamlText, data: serviceData },
    workerConfig,
    workerFiles,
    uiFiles,
    kind,
    readFile,
    inspectPath(repoRelativePath) {
      try {
        const found = lstatSync(join(repoRoot, repoRelativePath));
        const kind = found.isSymbolicLink() ? "link" : found.isDirectory() ? "directory" : "file";
        return { kind, size: found.size };
      } catch {
        return { kind: "missing", size: 0 };
      }
    },
    listDirectory(repoRelativePath) {
      const directory = join(repoRoot, repoRelativePath);
      return existsSync(directory) && statSync(directory).isDirectory()
        ? readdirSync(directory).sort()
        : [];
    },
    locatePackage(packageName) {
      const folder = packageName.split("/").at(-1) ?? packageName;
      const candidates = [join(repoRoot, "packages", folder)];
      for (const candidate of candidates) {
        if (existsSync(join(candidate, "package.json"))) return candidate;
      }
      try {
        const requireFromApp = createRequire(join(configRoot, "package.json"));
        return dirname(requireFromApp.resolve(`${packageName}/package.json`));
      } catch {
        return undefined;
      }
    },
    relativePath,
    allServiceYamlPaths: () =>
      walkFiles(repoRoot, (name) => name === "service.yaml").map(relativePath),
  };
}
