import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";

// Generates apps into a throwaway monorepo that vendors the baseline packages and checks that they
// type-check, build and pass baseline-check untouched. The kit's installed dependencies stand in for
// a `vp install` (the generated web app declares the template app's dependencies); the test is
// skipped where the kit is not around (a monorepo that vendors this package).
const kitRoot = resolve(process.cwd(), "../..");
const kitApp = join(kitRoot, "apps/web");
const VENDORED_PACKAGES = ["ui", "app-worker", "baseline-check", "preview-verify"];
const CREATE_APP_BIN = join(process.cwd(), "bin/index.ts");

let monorepo = "";

function run(command: string, args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv) {
  return execFileSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 240_000,
  });
}

function generate(args: readonly string[]): string {
  return run(process.execPath, [CREATE_APP_BIN, "--skip-requests", ...args], monorepo, {
    VP_CREATE_INTERACTIVE: "0",
  });
}

/**
 * Links an app folder to the kit's installed dependencies, as `vp install` would install them. Each
 * entry is linked on its own, never the folder: Vite keeps its pre-bundle cache in
 * node_modules/.vite, and a shared folder let the kit app's tests and the generated app's tests
 * (run side by side by `vp run -r test`) rewrite one deps_ssr directory at once, so one of them
 * failed with "Cannot find module .../deps_ssr/...".
 */
function linkDependencies(appFolder: string) {
  const installed = join(kitApp, "node_modules");
  const own = join(appFolder, "node_modules");
  mkdirSync(own, { recursive: true });
  for (const entry of readdirSync(installed)) {
    if (entry === ".vite") continue;
    symlinkSync(join(installed, entry), join(own, entry));
  }
}

describe.skipIf(!existsSync(kitApp))(
  "vp create app in a monorepo that vendors the baseline",
  () => {
    beforeAll(() => {
      monorepo = mkdtempSync(join(tmpdir(), "create-app-"));
      for (const name of VENDORED_PACKAGES) {
        mkdirSync(join(monorepo, "packages"), { recursive: true });
        symlinkSync(join(kitRoot, "packages", name), join(monorepo, "packages", name));
      }
      symlinkSync(join(kitRoot, "node_modules"), join(monorepo, "node_modules"));
      cpSync(join(kitRoot, "pnpm-workspace.yaml"), join(monorepo, "pnpm-workspace.yaml"));
      writeFileSync(
        join(monorepo, "package.json"),
        '{ "name": "fixture", "private": true, "version": "0.0.0" }\n',
      );
    });

    afterAll(() => {
      if (monorepo) rmSync(monorepo, { recursive: true, force: true });
    });

    test.each([undefined, "1"])(
      "complete options write a local app even with VP_CREATE_INTERACTIVE=%s",
      (interactive) => {
        const name = interactive === undefined ? "direct" : "with-flags";
        const args = [
          CREATE_APP_BIN,
          "--name",
          name,
          "--tile",
          "d",
          "--description",
          "A desk.",
          "--offline",
          "--skip-requests",
          "--skip-scripts",
        ];
        const env = { VP_CREATE_INTERACTIVE: interactive };
        const folder = join(monorepo, "apps", name);
        run(process.execPath, [...args, "--skip-files"], monorepo, env);
        expect(existsSync(folder)).toBe(false);
        expect(run(process.execPath, args, monorepo, env)).toContain(folder);
        const font = "public/fonts/Inter-Variable.woff2";
        expect(readFileSync(join(folder, font)).equals(readFileSync(join(kitApp, font)))).toBe(
          true,
        );
        expect(() => run(process.execPath, args, monorepo, env)).toThrow(
          /Directory already exists/,
        );
      },
    );

    test("refuses to overwrite an existing folder", () => {
      mkdirSync(join(monorepo, "apps/taken"), { recursive: true });
      expect(() => generate(["--name", "taken", "--tile", "t", "--description", "Taken."])).toThrow(
        /already exists/,
      );
    });

    test("a web app prints its follow-ups, type-checks, tests, builds and passes baseline-check", () => {
      const output = generate([
        "--name",
        "chores",
        "--tile",
        "c",
        "--description",
        "Shared chores.",
      ]);
      expect(output).toContain("infra/builds/workers.json");

      const appFolder = join(monorepo, "apps/chores");
      expect(existsSync(join(appFolder, "public/fonts/Inter-Variable.woff2"))).toBe(true);
      linkDependencies(appFolder);
      const bin = join(appFolder, "node_modules/.bin");

      // The Worker is declared in alchemy.run.ts: no config file, no generated types and no cf. These
      // steps run offline; the stack itself is only read by baseline-check below (with Alchemy
      // replaced by recorders), never planned, so no Cloudflare account is touched.
      for (const gone of ["cloudflare.config.ts", "deployment.json"]) {
        expect(existsSync(join(appFolder, gone)), gone).toBe(false);
      }
      run(process.execPath, ["--check", join(appFolder, "dev.mjs")], appFolder);
      run(join(bin, "tsc"), ["--noEmit", "-p", "tsconfig.json"], appFolder);
      run(join(bin, "tsc"), ["--noEmit", "-p", "worker/tsconfig.json"], appFolder);
      run(join(bin, "vp"), ["build"], appFolder);
      run(join(bin, "vp"), ["test", "run"], appFolder);

      const report = JSON.parse(
        run(
          process.execPath,
          [
            join(kitRoot, "packages/baseline-check/bin/baseline-check.mjs"),
            appFolder,
            "--json",
            "--repo-root",
            monorepo,
          ],
          monorepo,
        ),
      ) as {
        summary: { errors: number; warnings: number };
        findings: { ruleId: string; severity: string }[];
      };
      expect(report.summary.errors).toBe(0);
      // Until someone fills in service.yaml `access`, sign-in is off (BL-205 no admin, BL-502
      // empty team in both modes).
      expect(report.findings.filter((f) => f.severity === "warn").map((f) => f.ruleId)).toEqual([
        "BL-205",
        "BL-502",
        "BL-502",
      ]);
    }, 300_000);

    test("a service type-checks, runs its route tests and passes baseline-check", () => {
      generate([
        "--name",
        "ingest-gate",
        "--kind",
        "service",
        "--tile",
        "i",
        "--description",
        "Takes events in.",
      ]);
      const appFolder = join(monorepo, "apps/ingest-gate");
      linkDependencies(appFolder);
      const bin = join(appFolder, "node_modules/.bin");
      expect(existsSync(join(appFolder, "cloudflare.config.ts"))).toBe(false);
      expect(existsSync(join(appFolder, "alchemy.run.ts"))).toBe(true);
      run(process.execPath, ["--check", join(appFolder, "dev.mjs")], appFolder);
      run(join(bin, "tsc"), ["--noEmit", "-p", "worker/tsconfig.json"], appFolder);
      run(join(bin, "vp"), ["test", "run"], appFolder);

      const report = JSON.parse(
        run(
          process.execPath,
          [
            join(kitRoot, "packages/baseline-check/bin/baseline-check.mjs"),
            appFolder,
            "--json",
            "--repo-root",
            monorepo,
          ],
          monorepo,
        ),
      ) as { summary: { errors: number } };
      expect(report.summary.errors).toBe(0);
    }, 300_000);
  },
);
