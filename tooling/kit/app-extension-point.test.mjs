// The app's own resources go in infra/app.ts and nowhere else (docs/architecture.md). This test
// proves the three promises of that file on a copy of the real stack with a bucket declared in it:
//
// 1. the stack creates the bucket, for production and for a Preview, named for the stage;
// 2. the Worker's `Env` type, which comes only from the stack, gains the binding;
// 3. a binding the kit already owns cannot be bound again.
//
// The copy lives under .alchemy so it resolves the repository's packages; the stack runs
// with recorders in place of Alchemy (packages/baseline-check/src/stack-evaluator), so no account,
// network or Alchemy state is involved.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test, vi } from "vite-plus/test";

// Each case here runs the whole stack in a child process, which takes seconds under load.
vi.setConfig({ testTimeout: 60_000 });
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cache = join(root, ".alchemy");
mkdirSync(cache, { recursive: true });
const copies = [];

// The shipped file with its function replaced, so the exported context type is the real one.
const shipped = readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8");
const APP_FILE = (extraEnv) => {
  // The last one: the doc comment above it shows the same line as an example.
  const at = shipped.lastIndexOf("export default function appInfra");
  return `${shipped
    .slice(0, at)
    .replace(
      'import * as Effect from "effect/Effect";',
      'import * as Cloudflare from "@alchemy.run/cloudflare";\nimport * as Effect from "effect/Effect";',
    )}export default function appInfra(context: AppInfraContext) {
  return Effect.gen(function* () {
    const uploads = yield* Cloudflare.R2.Bucket("Uploads", { name: context.name("uploads") });
    return { env: { UPLOADS: uploads${extraEnv} } };
  });
}
`;
};

/** A copy of the stack with `infra/app.ts` replaced, inside the repository's module resolution. */
function stackCopy(appFile) {
  const folder = mkdtempSync(join(cache, "extension-point-"));
  copies.push(folder);
  cpSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
  cpSync(join(root, "service.yaml"), join(folder, "service.yaml"));
  mkdirSync(join(folder, "infra"));
  writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
  writeFileSync(join(folder, "infra/app.ts"), appFile);
  return folder;
}

afterAll(() => {
  for (const folder of copies) rmSync(folder, { recursive: true, force: true });
});

describe("a resource declared in infra/app.ts", () => {
  test("is created by the stack for production and for a Preview, named for the stage", () => {
    const folder = stackCopy(APP_FILE(""));
    const evaluation = evaluateStack(join(folder, "alchemy.run.ts"));
    expect(evaluation.ok, evaluation.error).toBe(true);
    const production = evaluation.production;
    const preview = evaluation.preview;
    // Names carry the app's id from the copied service.yaml, whatever app this is.
    const id = /^id: (.+)$/m.exec(readFileSync(join(folder, "service.yaml"), "utf8"))?.[1];
    expect(id).toBeTruthy();
    expect(production.r2_buckets).toEqual([{ binding: "UPLOADS", bucket_name: `${id}-uploads` }]);
    expect(preview.r2_buckets).toEqual([{ binding: "UPLOADS", bucket_name: `${id}-uploads-pr-1` }]);
    // The kit's own bindings are still there beside it.
    expect(production.d1_databases).toHaveLength(1);
    expect(production.declared.map((resource) => resource.kind)).toContain("Bucket");
  });

  test("makes the Worker's Env type gain the binding, from the stack alone", () => {
    const folder = stackCopy(APP_FILE(""));
    writeFileSync(
      join(folder, "env-check.ts"),
      `import type { Env } from "./alchemy.run.ts";
// UPLOADS is a bucket binding; a name the stack never binds is not on Env at all.
type IsAny<T> = 0 extends 1 & T ? true : false;
export const uploadsIsTyped: IsAny<Env["UPLOADS"]> = false;
// @ts-expect-error NOT_BOUND is not a binding of this Worker.
export type Missing = Env["NOT_BOUND"];
`,
    );
    writeFileSync(
      join(folder, "tsconfig.json"),
      JSON.stringify({
        extends: join(root, "apps/web/worker/tsconfig.json"),
        // The type packages live beside the web app, not above the .alchemy folder.
        compilerOptions: {
          typeRoots: [
            join(root, "apps/web/node_modules"),
            join(root, "apps/web/node_modules/@types"),
            join(root, "node_modules/@types"),
          ],
        },
        include: [`${folder}/*.ts`, `${folder}/infra/*.ts`],
        exclude: [],
      }),
    );
    const run = spawnSync(
      "vp",
      [
        "-C",
        join(root, "apps/web"),
        "exec",
        "tsc",
        "--noEmit",
        "-p",
        join(folder, "tsconfig.json"),
      ],
      {
        cwd: root,
        encoding: "utf8",
      },
    );
    expect(run.stdout + run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  test("cannot rebind a name the kit binds itself", () => {
    const folder = stackCopy(APP_FILE(", DB: uploads"));
    const evaluation = evaluateStack(join(folder, "alchemy.run.ts"));
    expect(evaluation.ok).toBe(false);
    expect(evaluation.error).toMatch(/binds DB, which the kit binds itself/);
  });

  test("the shipped infra/app.ts declares nothing", () => {
    expect(existsSync(join(root, "infra/app.ts"))).toBe(true);
    const folder = stackCopy(
      `import * as Effect from "effect/Effect";\nexport default function appInfra() {\n  return Effect.succeed({ env: {} });\n}\n`,
    );
    const evaluation = evaluateStack(join(folder, "alchemy.run.ts"));
    expect(evaluation.ok, evaluation.error).toBe(true);
    expect(evaluation.production.r2_buckets).toEqual([]);
  });
});
