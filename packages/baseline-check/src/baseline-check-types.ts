/**
 * Whether a finding blocks `baseline-check` (error), advises (warn) or only records why a rule
 * did not apply to this app (info; the rule passes).
 */
export type FindingSeverity = "error" | "warn" | "info";

/** One place where an app breaks a baseline rule. */
export interface BaselineFinding {
  /** Rule id from docs/baseline.md, e.g. `BL-402`. */
  readonly ruleId: string;
  readonly severity: FindingSeverity;
  readonly message: string;
  /** Path relative to the repo root. */
  readonly file: string;
  /** 1-based line, when the problem sits on a specific line. */
  readonly line?: number;
  /** How to fix it. */
  readonly fix: string;
}

/** A source file read for checking. */
export interface ProjectFile {
  /** Path relative to the repo root, with forward slashes. */
  readonly path: string;
  readonly text: string;
}

/** The parsed `service.yaml` fields the rules read; every field may be missing or wrong. */
export interface ServiceManifestFields {
  readonly schemaVersion?: unknown;
  readonly id?: unknown;
  readonly app?: unknown;
  readonly kind?: unknown;
  readonly baseline?: { readonly version?: unknown } | null;
  readonly cloudflare?: { readonly configPath?: unknown } | null;
  /** The frame's settings: the assistant panel (`assistant.origin`, or the older `dockOrigin`) and the asset register's address (BL-304, BL-505). */
  readonly frame?: {
    readonly assistant?: unknown;
    readonly dockOrigin?: unknown;
    readonly atlasUrl?: unknown;
  } | null;
  /** `external`: bindings whose resource another stack declares (BL-602). */
  readonly alchemy?: { readonly external?: unknown } | null;
}

/** Where the Worker's configuration came from. */
export type WorkerConfigSource =
  | "alchemy.run.ts"
  | "cloudflare.config.ts"
  | "wrangler.jsonc"
  | "missing";

/**
 * The Worker as the rules read it, taken from the app's Alchemy stack (`alchemy.run.ts`) by running
 * its program for production and for a Preview with recorders in place of Alchemy. `data` is the
 * production Worker in one normalised shape (snake_case keys, `main` relative to `configRoot`,
 * bindings as lists: `vars`, `d1_databases`, `r2_buckets`, `kv_namespaces`, `queues.producers`,
 * `services`, `durable_objects`, and `declared`, every resource the stack constructed for the
 * stage); `previews` is the same shape for a Preview stage. Bindings written by hand for a
 * resource another stack owns carry `external: true`.
 */
export interface WorkerConfigSnapshot {
  /** Repo-relative path of the stack file (or the path where it is expected). */
  readonly path: string;
  readonly source: WorkerConfigSource;
  /** The file text, for line numbers. */
  readonly text: string | undefined;
  readonly data: Readonly<Record<string, unknown>> | undefined;
  /** Why `alchemy.run.ts` could not be evaluated, when it exists but fails. */
  readonly loadError?: string;
}

/** Everything the rules know about the app under check. */
export interface BaselineProject {
  /** Absolute app directory given on the command line. */
  readonly appDir: string;
  /** Absolute directory holding `service.yaml` and `alchemy.run.ts`. */
  readonly configRoot: string;
  /** Absolute repository root, for cross-app and package lookups. */
  readonly repoRoot: string;
  readonly now: Date;
  readonly serviceYaml: {
    readonly path: string;
    readonly text: string | undefined;
    readonly data: ServiceManifestFields | undefined;
  };
  readonly workerConfig: WorkerConfigSnapshot;
  /** Worker sources (excluding tests): the directory of the Worker entrypoint. */
  readonly workerFiles: readonly ProjectFile[];
  /** Browser sources (excluding tests): `<appDir>/src`. */
  readonly uiFiles: readonly ProjectFile[];
  /** `kind` from service.yaml, or `web` when it cannot be read. */
  readonly kind: "web" | "service";
  /** Reads a repo-relative file, or `undefined` when absent. */
  readFile(repoRelativePath: string): string | undefined;
  /** What a repo-relative path is, without following a symbolic link; `size` is a file's byte length. */
  inspectPath(repoRelativePath: string): {
    readonly kind: "file" | "link" | "directory" | "missing";
    readonly size: number;
  };
  /** Lists repo-relative file paths directly inside a repo-relative directory. */
  listDirectory(repoRelativePath: string): readonly string[];
  /** Finds a workspace package directory (absolute) such as `@secretcity/app-worker`. */
  locatePackage(packageName: string): string | undefined;
  /** Repo-relative path of an absolute path. */
  relativePath(absolutePath: string): string;
  /** Repo-relative paths of every `service.yaml` in the repo. */
  allServiceYamlPaths(): readonly string[];
}

/** A rule the checker evaluates statically. */
export interface StaticRule {
  readonly id: string;
  readonly title: string;
  /**
   * Returns guidance when this project cannot be checked statically (for example the file the
   * rule verifies against is not in the repository); the rule is then reported as manual.
   */
  manualGuidance?(project: BaselineProject): string | undefined;
  check(project: BaselineProject): readonly BaselineFinding[];
}

/** A rule that needs a running app or a person; reported as manual with guidance. */
export interface ManualRule {
  readonly id: string;
  readonly title: string;
  readonly manual: string;
}

/** One rule's outcome in the report. */
export type RuleOutcome = "pass" | "fail" | "manual";

/** The full result of checking one app. */
export interface BaselineReport {
  readonly app: string;
  readonly baselineVersion: string;
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly notes: number;
    readonly manual: number;
  };
  readonly rules: readonly {
    readonly id: string;
    readonly title: string;
    readonly outcome: RuleOutcome;
  }[];
  readonly findings: readonly BaselineFinding[];
  readonly manual: readonly {
    readonly ruleId: string;
    readonly title: string;
    readonly guidance: string;
  }[];
}
