import { createHash } from "node:crypto";
import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { claimsBaselineAtLeast, finding } from "./rule-helpers.ts";

function migrationsDirectory(project: BaselineProject): string {
  const databases = project.workerConfig.data?.d1_databases;
  if (Array.isArray(databases)) {
    for (const database of databases) {
      if (database !== null && typeof database === "object") {
        const dir = (database as Record<string, unknown>).migrations_dir;
        if (typeof dir === "string") return project.relativePath(`${project.configRoot}/${dir}`);
      }
    }
  }
  return project.relativePath(`${project.configRoot}/migrations`);
}

function baselineMigrationNames(project: BaselineProject): readonly string[] | undefined {
  const packageDirectory = project.locatePackage("@secretcity/app-worker");
  if (!packageDirectory) return undefined;
  return project
    .listDirectory(project.relativePath(`${packageDirectory}/migrations`))
    .filter((name) => name.endsWith(".sql"));
}

function baselineMigrationPath(project: BaselineProject, name: string): string {
  const packageDirectory = project.locatePackage("@secretcity/app-worker") ?? "";
  return project.relativePath(`${packageDirectory}/migrations/${name}`);
}

/**
 * The baseline minor release that introduced each migration after 0.6.0. An app that claims an
 * older release gets a warning, not an error, for a missing one: it adds the file when it takes
 * that release.
 */
const MIGRATION_SINCE_MINOR: Readonly<Record<string, number>> = {};

/**
 * Baseline migrations released before 1.0 for an integration 1.0 does not ship. 1.0 no longer
 * carries them, but a database that applied one must keep its copy unchanged (Alchemy refuses a
 * deploy when an applied file goes missing), so an app may still hold them.
 */
const RETIRED_BASELINE_MIGRATIONS: Readonly<Record<string, string>> = {
  // SHA-256 of the released files; any other content under these names is an app migration in
  // the reserved range.
  "9001_baseline_app_user_profiles.sql":
    "1c41c685b4673381d214cbd3dc921f9f740c3587fc082283742abb304e75646f", // gitleaks:allow (a SHA-256, not a secret)
  "9002_baseline_module_policy.sql":
    "55e6bf00b254c17d4d124fa16c36fa7dac9266e2c079453a961a494c3407cb93", // gitleaks:allow (a SHA-256, not a secret)
};

/** True when `name` is a retired baseline migration with its released bytes. */
export function isReleasedRetiredMigration(
  name: string,
  content: string | undefined,
  released: Readonly<Record<string, string>> = RETIRED_BASELINE_MIGRATIONS,
): boolean {
  const expected = released[name];
  return (
    expected !== undefined &&
    content !== undefined &&
    createHash("sha256").update(content, "utf8").digest("hex") === expected
  );
}

/** BL-201: the app's D1 has the baseline migrations, byte-identical. */
const baselineMigrationsPresent: StaticRule = {
  id: "BL-201",
  title:
    "The app's D1 has the baseline directory migrations from @secretcity/app-worker, byte-identical",
  check(project) {
    if (project.kind !== "web") {
      return [
        finding(
          "BL-201",
          "info",
          project.serviceYaml.path,
          "Skipped: a headless service has no user directory to migrate.",
          "Web apps carry the baseline directory migrations; a service needs none.",
        ),
      ];
    }
    const directory = migrationsDirectory(project);
    const names = baselineMigrationNames(project);
    if (!names) {
      return [
        finding(
          "BL-201",
          "error",
          project.serviceYaml.path,
          "Cannot find @secretcity/app-worker to compare migrations against.",
          "Add `@secretcity/app-worker` (workspace or vendored package) so its migrations can be compared.",
        ),
      ];
    }
    const found = [];
    for (const name of names) {
      const copy = project.readFile(`${directory}/${name}`);
      const original = project.readFile(baselineMigrationPath(project, name));
      if (copy === undefined) {
        const since = MIGRATION_SINCE_MINOR[name];
        found.push(
          finding(
            "BL-201",
            since === undefined || claimsBaselineAtLeast(project, since) ? "error" : "warn",
            `${directory}/${name}`,
            `Baseline migration ${name} is missing.`,
            "Run `vp run baseline:sync-migrations` (or copy the file from @secretcity/app-worker unchanged).",
          ),
        );
      } else if (copy !== original) {
        found.push(
          finding(
            "BL-201",
            "error",
            `${directory}/${name}`,
            `Baseline migration ${name} differs from @secretcity/app-worker.`,
            "Never edit baseline migrations: restore the original with `vp run baseline:sync-migrations` and put app changes in a new numbered file.",
          ),
        );
      }
    }
    return found;
  },
};

/**
 * Migration files listed in service.yaml `migrations.appliedBeforeBaseline`: files that share a
 * number but were applied before the app took the baseline, so they can never be renamed.
 */
function appliedBeforeBaselineMigrations(project: {
  serviceYaml: { data?: unknown };
}): Set<string> {
  const data = project.serviceYaml.data;
  const migrations =
    data !== null && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)["migrations"]
      : undefined;
  const list =
    migrations !== null && typeof migrations === "object" && !Array.isArray(migrations)
      ? (migrations as Record<string, unknown>)["appliedBeforeBaseline"]
      : undefined;
  return new Set(
    Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [],
  );
}

/** BL-202: baseline migrations are 9001+, app migrations stay below 9000, numbers are unique. */
const migrationNumbering: StaticRule = {
  id: "BL-202",
  title:
    "Baseline migrations are numbered 9001 and up; app migrations stay below 9000; numbers are unique",
  check(project) {
    const directory = migrationsDirectory(project);
    const baselineNames = new Set(baselineMigrationNames(project) ?? []);
    const appliedBeforeBaseline = appliedBeforeBaselineMigrations(project);
    const found = [];
    const owners = new Map<string, string>();
    for (const name of project.listDirectory(directory).filter((entry) => entry.endsWith(".sql"))) {
      const number = /^(\d+)_/.exec(name)?.[1];
      const path = `${directory}/${name}`;
      if (number === undefined) {
        found.push(
          finding(
            "BL-202",
            "error",
            path,
            `Migration ${name} does not start with a number and underscore.`,
            "Name migrations `<number>_<description>.sql`.",
          ),
        );
        continue;
      }
      const prior = owners.get(number);
      const acknowledged =
        prior !== undefined && appliedBeforeBaseline.has(name) && appliedBeforeBaseline.has(prior);
      if (prior !== undefined && !acknowledged) {
        found.push(
          finding(
            "BL-202",
            "error",
            path,
            `Migration number ${number} is shared with ${prior}.`,
            "Renumber the new, unapplied file to the next free number; never rename an applied one.",
          ),
        );
      } else {
        owners.set(number, name);
      }
      if (
        !baselineNames.has(name) &&
        !isReleasedRetiredMigration(name, project.readFile(path)) &&
        Number(number) >= 9000
      ) {
        found.push(
          finding(
            "BL-202",
            "error",
            path,
            `App migration ${name} uses the reserved 9000+ range.`,
            "Number app migrations below 9000; 9001 and up belong to the baseline.",
          ),
        );
      }
    }
    return found;
  },
};

/** The people and profile rules that can be checked statically, BL-201 and BL-202. */
export const directoryRules: readonly StaticRule[] = [
  baselineMigrationsPresent,
  migrationNumbering,
];
