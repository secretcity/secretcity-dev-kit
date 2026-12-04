import { describe, expect, test } from "vite-plus/test";
import {
  appEnvironmentFor,
  isPreviewRun,
  previewSignInFrom,
  resourceNameFor,
  stageFromArgv,
  stageKind,
  workerNameFor,
} from "./stack-stage.mjs";

describe("stage kinds", () => {
  test("prod is production, pr-<n> is a preview, and nothing else is accepted", () => {
    expect(stageKind("prod", { isLocalDev: false })).toBe("production");
    expect(stageKind("pr-12", { isLocalDev: false })).toBe("preview");
    for (const stage of [
      "pr-01",
      "PR-1",
      "live_me",
      "dev_me",
      "staging",
      "pr-1\n",
      "",
      undefined,
    ]) {
      expect(() => stageKind(stage, { isLocalDev: false })).toThrow(/not prod or pr-<n>/);
    }
  });

  test("alchemy dev takes the stage local and refuses every other, so dev mode never gives prod a local stack", () => {
    expect(stageKind("local", { isLocalDev: true })).toBe("local");
    for (const stage of ["prod", "dev_me", "pr-3", "", undefined]) {
      expect(() => stageKind(stage, { isLocalDev: true })).toThrow(/dev mode/);
    }
  });
});

describe("what each kind of stage binds and names", () => {
  test("only production binds APP_ENV=production; a Preview binds preview; dev binds local", () => {
    expect(appEnvironmentFor("production")).toBe("production");
    expect(appEnvironmentFor("preview")).toBe("preview");
    expect(appEnvironmentFor("local")).toBe("local");
  });

  test("every physical name in a Preview stage contains the stage; production keeps its own", () => {
    expect(workerNameFor("production", "my-app", "prod")).toBe("my-app");
    expect(workerNameFor("preview", "my-app", "pr-12")).toBe("my-app-pr-12");
    expect(resourceNameFor("production", "my-app", "prod", "uploads")).toBe("my-app-uploads");
    expect(resourceNameFor("preview", "my-app", "pr-12", "uploads")).toBe("my-app-uploads-pr-12");
    expect(resourceNameFor("preview", "my-app", "pr-12", "users")).toContain("pr-12");
  });

  test("a name that would need cutting is refused, so the stage is never cut off", () => {
    expect(() => resourceNameFor("preview", "a".repeat(50), "pr-123456789", "uploads")).toThrow(
      /longer than 63/,
    );
    expect(() => workerNameFor("preview", "a".repeat(60), "pr-12")).toThrow();
  });
});

describe("sign-in values of a stage with no Access application", () => {
  test("come from the environment as plain values", () => {
    const aud = "a".repeat(64);
    expect(
      previewSignInFrom({
        PREVIEW_ACCESS_AUD: ` ${aud} `,
        PREVIEW_ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
        PREVIEW_VERIFIER_CLIENT_ID: "client",
      }),
    ).toEqual({
      accessAudience: aud,
      accessTeamDomain: "https://team.cloudflareaccess.com",
      agentClientId: "client",
    });
  });

  test("missing or blank values are empty, which makes the Worker refuse every request", () => {
    const empty = { accessAudience: "", accessTeamDomain: "", agentClientId: "" };
    expect(previewSignInFrom({})).toEqual(empty);
    expect(previewSignInFrom({ PREVIEW_ACCESS_AUD: "   " })).toEqual(empty);
    expect(previewSignInFrom(undefined)).toEqual(empty);
  });
});

describe("which state store a run uses", () => {
  test("the stage comes from --stage, in either spelling", () => {
    expect(stageFromArgv(["node", "alchemy", "deploy", "--stage", "pr-12", "--yes"])).toBe("pr-12");
    expect(stageFromArgv(["deploy", "--stage=pr-7"])).toBe("pr-7");
    expect(stageFromArgv(["deploy"])).toBe("");
    expect(stageFromArgv(["deploy", "--stage"])).toBe("");
    expect(stageFromArgv(undefined)).toBe("");
  });
  test("a pr-<n> stage, or the Preview owner variable, is a Preview run; prod is not", () => {
    expect(isPreviewRun({ argv: ["--stage", "pr-12"], env: {} })).toBe(true);
    expect(
      isPreviewRun({
        argv: ["pr-preview-plan.mjs", "pr-12"],
        env: { KIT_PREVIEW_OWNER: "github:1#12" },
      }),
    ).toBe(true);
    for (const stage of ["prod", "pr-01", "pr-12x", "PR-12", "local", ""]) {
      expect(isPreviewRun({ argv: ["--stage", stage], env: {} })).toBe(false);
    }
    expect(isPreviewRun({ argv: ["--stage", "prod"], env: { KIT_PREVIEW_OWNER: "  " } })).toBe(
      false,
    );
  });
});
