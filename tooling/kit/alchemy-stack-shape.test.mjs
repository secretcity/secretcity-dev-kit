// What the stack must never do, held as tests on its source so a later edit that breaks one fails
// here. The stage behaviour itself (names, sign-in values, bindings) is tested where it lives:
// packages/app-worker/src/stack-stage.test.mjs and, on the evaluated stack,
// packages/baseline-check (BL-704, BL-706).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const withoutComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const stack = withoutComments(read("alchemy.run.ts"));

describe("sign-in stays closed in every kind of stage", () => {
  test("the Access application is declared only in the production branch", () => {
    const declarations = [...stack.matchAll(/Cloudflare\.Access\.Application\s*\(/g)];
    expect(declarations).toHaveLength(1);
    const production = stack.indexOf("if (production) {");
    const preview = stack.indexOf("} else if (preview) {");
    expect(production).toBeGreaterThan(-1);
    expect(preview).toBeGreaterThan(production);
    expect(declarations[0].index).toBeGreaterThan(production);
    expect(declarations[0].index).toBeLessThan(preview);
  });

  test("a Preview takes its sign-in values from the environment and a local run binds none", () => {
    const afterPreview = stack.slice(stack.indexOf("} else if (preview) {"));
    expect(afterPreview.slice(0, 400)).toContain("previewSignInFrom(process.env)");
    // The values start empty, which the Worker answers by refusing every request.
    expect(stack).toMatch(/let accessAudience = ""/);
    expect(stack).toMatch(/let accessTeamDomain = ""/);
  });

  test("production binds the audience of the application it declared, not a value from the environment", () => {
    expect(stack).toMatch(/accessAudience = application\.aud/);
    expect(stack).not.toMatch(/ACCESS_AUD:\s*process\.env/);
  });

  test("the local identity is honoured by the Worker only under the Vite dev server", () => {
    const entry = withoutComments(read("apps/web/worker/entry.ts"));
    expect(entry).toMatch(/import\.meta\.env\.DEV/);
    for (const use of entry.matchAll(/LOCAL_USER_(?:EMAIL|GROUPS)/g)) {
      const lead = entry.slice(Math.max(0, use.index - 600), use.index);
      expect(lead, "a use of LOCAL_USER_* outside a DEV guard").toContain("import.meta.env.DEV");
    }
  });
});

describe("the mode and stage are read before the app's code runs", () => {
  test("infra/app.ts is imported inside the Worker's program, after the file has read its inputs", () => {
    // A static import would run the app's code before this file's own body. A dynamic one runs it
    // only once the mode, the stage and service.yaml are fixed, and the program checks after.
    expect(stack).not.toMatch(/^import [^\n]*from "\.\/infra\/app\.ts"/m);
    const importAt = stack.indexOf('import("./infra/app.ts")');
    expect(importAt).toBeGreaterThan(-1);
    expect(stack.slice(importAt, importAt + 200)).toMatch(/yield\* requireSameMode/);
    expect(stack).toMatch(/serviceYamlAtLoad/);
  });

  test("both programs refuse a changed mode, and a Preview refuses backend: local", () => {
    expect(stack.match(/yield\* requireSameMode/g)).toHaveLength(3);
    expect(stack).toMatch(/preview && !isLocalDev && stateStore\.backend === "local"/);
    expect(stack).toMatch(/isLocalDev = loadedMode\.isLocalDev/);
    expect(stack).not.toMatch(/process\.env\.ALCHEMY_DEV/);
  });
});

describe("no kit binding is an un-yielded resource Effect", () => {
  test("every resource the stack declares is yielded before it can go into env", () => {
    const own = read("alchemy.run.ts").replace(/^\s*(\/\/|\/?\*).*$/gm, "");
    // `const x = Cloudflare.Family.Kind(...)` (no yield*; `web`, the Worker itself, is the one exception) would leave an Effect to be put in env, which
    // leaves the Worker's props unresolved at plan time and breaks the 1.x adoption (docs/state.md).
    expect(own).not.toMatch(/(const|let)\s+(?!web\b)\w+\s*=\s*Cloudflare\.\w+(\.\w+)?\s*\(/);
    expect(own).toMatch(/const users = yield\* Cloudflare\.D1\.Database\(/);
    expect(own).toMatch(/DB: users,/);
  });
});

describe("the stack and the kit's scripts never take over or force", () => {
  test("nothing adopts resources", () => {
    // The app's own extension never adopts. The stack adopts in one way only: the Web Worker, through
    // `adopt(adoptsWorker)` (alchemy.adoptWorker, production, tooling/kit/infra-adopt.mjs guards the
    // plan), with the Access application pinned to `adopt(false)`.
    expect(withoutComments(read("infra/app.ts")), "infra/app.ts").not.toMatch(/\badopt\b|--adopt/);
    // Whole-line comments only: the block-comment pattern above would also eat code between the two
    // glob strings of the Worker's memo settings.
    const own = read("alchemy.run.ts").replace(/^\s*(\/\/|\/?\*).*$/gm, "");
    expect(own).not.toMatch(/--adopt|adopt\(true\)/);
    // One adopt(adoptsWorker) for the Worker; every other use is the pin adopt(false): the Worker's
    // props effect, the Access application, both databases and the app's own effect.
    expect([...own.matchAll(/\badopt\(([^)]*)\)/g)].map((match) => match[1]).sort()).toEqual([
      "adoptsWorker",
      "false",
      "false",
      "false",
      "false",
      "false",
    ]);
    // The engine never takes the global switch.
    expect(withoutComments(read("tooling/kit/infra-engine.mjs"))).toMatch(/adopt: false/);
    // The reference site's own stack never adopts anything, in any form. It is checked where the kit
    // has it; an app made from the kit does not (copier.yml leaves apps/reference out).
    const referenceStack = "apps/reference/alchemy.run.ts";
    if (existsSync(join(root, referenceStack))) {
      expect(withoutComments(read(referenceStack)), referenceStack).not.toMatch(
        /\badopt\b|--adopt/,
      );
    }
    const kit = readdirSync(join(root, "tooling/kit"))
      .filter((name) => name.endsWith(".mjs") && !/\.test\./.test(name))
      .map((name) => [name, withoutComments(read(`tooling/kit/${name}`))]);
    for (const [name, source] of kit) {
      // Only the state store's refusal list may name it.
      if (name === "state-store.mjs") continue;
      expect(source, name).not.toMatch(/--adopt/);
    }
  });

  test("--yes appears only where the store-checked command builder is", () => {
    const offenders = readdirSync(join(root, "tooling/kit"))
      .filter((name) => name.endsWith(".mjs") && !/\.test\./.test(name))
      .filter((name) => name !== "state-store.mjs")
      .filter((name) => /["'`]--yes["'`]/.test(withoutComments(read(`tooling/kit/${name}`))));
    expect(offenders).toEqual([]);
  });

  test("the remote state store is chosen only when Alchemy is not in dev mode", () => {
    expect(stack).toMatch(
      /isLocalDev\s*\|\|[^?]*\?\s*Alchemy\.localState\(\)\s*:\s*Cloudflare\.state\(/,
    );
    expect(stack.match(/Cloudflare\.state\(/g)).toHaveLength(1);
  });
});
