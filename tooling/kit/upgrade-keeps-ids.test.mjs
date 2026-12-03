// An app made with kit 1.x holds its production resources in Alchemy state under the logical ids
// kit 1.2.0's alchemy.run.ts used. A new id for the same physical name makes the first 2.0 apply
// adopt the object by name and then delete the old id as an orphan, which deletes the database
// (docs/state.md, "An app deployed with a 1.x kit"). So every production resource of 1.2.0 must be
// declared again under the same id, kind and name, or be on the explicit list below.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");

/** What 1.2.0 declared in production and 2.0 deliberately no longer does, with how it is handled. */
const LEFT_IN_1X_STATE = {
  StateExports: {
    kind: "R2.Bucket",
    handling:
      "R2 refuses to delete a non-empty bucket, so the first 2.0 apply stops with BucketNotEmpty until the exports are copied across (docs/state.md, 'An app deployed with a 1.x kit').",
  },
};

/** The resources kit 1.2.0's alchemy.run.ts declared: [{ family, kind, id, name }]. */
function declaredIn12(stackName) {
  const source = read("tooling/kit/fixtures/kit-1.2.0-alchemy.run.ts.txt");
  const found = [];
  const pattern = /Cloudflare\.(\w+)\.(\w+)\("(\w+)",\s*\{[\s\S]*?\bname:\s*(`[^`]*`|stackName)/g;
  for (const match of source.matchAll(pattern)) {
    const [, family, kind, id, name] = match;
    found.push({
      family,
      kind,
      id,
      name: name === "stackName" ? stackName : name.slice(1, -1).replace("${stackName}", stackName),
    });
  }
  return found;
}

// The kit's stack with the kit's shipped default infra/app.ts, never the app's own.
const folder = mkdtempSync(join(root, ".stack-upgrade-"));
mkdirSync(join(folder, "infra"));
copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
copyFileSync(join(root, "infra/context.ts"), join(folder, "infra/context.ts"));
copyFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), join(folder, "infra/app.ts"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const stackName = /^id:\s*(\S+)/m.exec(read("service.yaml"))[1];
const evaluation = evaluateStack(join(folder, "alchemy.run.ts"));
const production = evaluation.ok ? evaluation.production.declared : [];
const previewStage = evaluation.ok ? evaluation.preview.declared : [];

describe("a 1.x app's first 2.0 plan keeps its production resources", () => {
  test("control: the 1.2.0 fixture lists the four resources the docs talk about", () => {
    expect(declaredIn12(stackName).map((item) => item.id)).toEqual([
      "UsersProduction",
      "UsersPreview",
      "StateExports",
      "SignIn",
    ]);
  });

  test("the 2.0 stack evaluates", () => {
    expect(evaluation.ok, evaluation.ok ? "" : evaluation.error).toBe(true);
  });

  test.each(declaredIn12(stackName))(
    "$id ($family.$kind, $name) is declared again in production, or is on the list",
    ({ family, kind, id, name }) => {
      const same = production.find((item) => item.id === id);
      if (same === undefined) {
        const listed = LEFT_IN_1X_STATE[id];
        expect(listed, `${id} is neither declared in production nor on the list`).toBeDefined();
        expect(listed.kind).toBe(`${family}.${kind}`);
        expect(listed.handling.length).toBeGreaterThan(20);
        return;
      }
      expect({ family: same.family, kind: same.kind, name: same.name }).toEqual({
        family,
        kind,
        name,
      });
    },
  );

  test("the list holds only what the docs say is left behind", () => {
    expect(Object.keys(LEFT_IN_1X_STATE)).toEqual(["StateExports"]);
    const docs = read("docs/state.md");
    expect(docs).toContain("-infra-state");
    expect(docs).toContain("BucketNotEmpty");
  });

  test("no D1 database of 1.2.0 is dropped, renamed or left destroyable", () => {
    const databases = declaredIn12(stackName).filter((item) => item.kind === "Database");
    expect(databases.length).toBeGreaterThan(0);
    for (const database of databases) {
      expect(LEFT_IN_1X_STATE[database.id]).toBeUndefined();
      const now = production.find((item) => item.id === database.id);
      expect(now?.name).toBe(database.name);
      // A removed declaration forgets the state row and never calls the provider's delete.
      expect(now?.removalPolicy, `${database.id} must be retained`).toBe("retain");
    }
  });

  test("every production D1 database is retained, and a new id never reuses an old name", () => {
    const databases = production.filter((item) => item.kind === "Database");
    for (const database of databases) expect(database.removalPolicy).toBe("retain");
    const names = databases.map((item) => item.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("a Preview stage may use its own ids, and its database is destroyed with it", () => {
    const users = previewStage.find((item) => item.kind === "Database");
    expect(users?.removalPolicy).toBe("destroy");
    expect(production.map((item) => item.name)).not.toContain(users?.name);
  });
});
