import { afterEach, describe, expect, test } from "vite-plus/test";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";
import { evaluateStack, evaluationBaseEnvironment } from "./worker-config.ts";

let fixture: FixtureProject | undefined;
const saved = { ...process.env };

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
  for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
  Object.assign(process.env, saved);
});

describe("the process that evaluates a stack gets a minimal environment", () => {
  test("it holds PATH, HOME and the TMPDIR of the run, and nothing else", () => {
    expect(
      evaluationBaseEnvironment({
        PATH: "/bin",
        HOME: "/home/me",
        TMPDIR: "/scratch",
        CLOUDFLARE_API_TOKEN: "secret",
        ALCHEMY_PROFILE: "work",
        KIT_PREVIEW_OWNER: "x",
        CI: "false",
      }),
    ).toEqual({ PATH: "/bin", HOME: "/home/me", TMPDIR: "/scratch" });
  });

  test("a CLOUDFLARE_API_TOKEN, an ALCHEMY_ variable and a PREVIEW_ one in the caller never reach the stack's code", () => {
    fixture = createFixtureProject("passing-web");
    // The stack reports what its own process can see, as bound text values.
    fixture.replaceInFile(
      "alchemy.run.ts",
      "        APP_ENV:",
      "        SEEN_TOKEN: process.env.CLOUDFLARE_API_TOKEN ?? 'absent',\n        SEEN_PROFILE: process.env.ALCHEMY_PROFILE ?? 'absent',\n        SEEN_AUD: process.env.PREVIEW_ACCESS_AUD ?? 'absent',\n        APP_ENV:",
    );
    process.env.CLOUDFLARE_API_TOKEN = "t".repeat(40);
    process.env.ALCHEMY_PROFILE = "work";
    process.env.PREVIEW_ACCESS_AUD = "a".repeat(64);
    const evaluation = evaluateStack(`${fixture.root}/alchemy.run.ts`);
    expect(evaluation.ok, evaluation.ok ? "" : evaluation.error).toBe(true);
    if (!evaluation.ok) return;
    for (const stage of [evaluation.production, evaluation.preview]) {
      expect(stage.vars).toMatchObject({
        SEEN_TOKEN: "absent",
        SEEN_PROFILE: "absent",
        SEEN_AUD: "absent",
      });
    }
  });
});
