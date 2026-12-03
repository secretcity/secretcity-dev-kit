// The retained export bucket must survive `alchemy destroy` of any app stack. Alchemy destroys what
// the stack's state records, and the state records what the stack's program declares. So the files
// that declare the stack (alchemy.run.ts, and infra/app.ts which the app owns) must not declare the
// export bucket, by name or by a state-store name that would build it.
//
// Limit: this reads the stack's source, not Alchemy's own plan or destroy graph. A destroy removes
// only what the state records and the state records only what the stack declares, so the proxy is
// sound, but it would not see a bucket a stack takes over later with `--adopt` (which the kit's
// own Alchemy command builder refuses; tooling/kit/state-store.test.mjs holds that).
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { STATE_STORE_WORKER } from "./deploy-steps.mjs";
import { exportBucketName } from "./state-store.mjs";

// Comments are removed: the shipped app file documents a bucket in an example.
const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const stackFiles = {
  "alchemy.run.ts": read("alchemy.run.ts"),
  "infra/app.ts": read("infra/app.ts"),
  // The reference site's own stack (docs/reference-site.md) is a stack too.
  "apps/reference/alchemy.run.ts": read("apps/reference/alchemy.run.ts"),
};

/** True when a stack source declares an R2 bucket resource. */
const declaresBucket = (source) => /\bR2\s*\.\s*Bucket\s*\(/.test(source);

describe("the retained export bucket is not a resource of the app stack", () => {
  test("the stack and the shipped app file declare no R2 bucket at all", () => {
    for (const [name, source] of Object.entries(stackFiles)) {
      expect(declaresBucket(source), name).toBe(false);
    }
  });

  test("nothing in the stack names the export bucket or builds its name", () => {
    for (const [name, source] of Object.entries(stackFiles)) {
      for (const storeName of [STATE_STORE_WORKER, "acme-state", "team_a"]) {
        expect(source, name).not.toContain(exportBucketName(storeName));
      }
      expect(source, name).not.toMatch(/exportBucketName|StateExports|state-exports/);
    }
  });

  test("the control: the same check does see a bucket when a stack declares one", () => {
    const withBucket = 'yield* Cloudflare.R2.Bucket("StateExports", { name: "x" });';
    expect(declaresBucket(withBucket)).toBe(true);
    expect(withBucket).toMatch(/StateExports/);
  });

  test("the stack names its state store and creates nothing for it", () => {
    const stack = stackFiles["alchemy.run.ts"];
    expect(stack).toContain("Cloudflare.state(");
    expect(stack).not.toMatch(
      /Cloudflare\.(?:Worker|DurableObject|SecretsStore)[A-Za-z.]*\(\s*"State/,
    );
  });
});
