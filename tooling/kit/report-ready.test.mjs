import { expect, test } from "vite-plus/test";
import { DESCRIPTIONS, readForge, refusal, statusCommand } from "./report-ready.mjs";

const sha = "c7736a01a09cfb7c877d75f09468eef82d6bf7bf";

test("the forge comes from service.yaml and defaults to github", () => {
  expect(readForge("id: chores\n")).toBe("github");
  expect(readForge("forge: gitlab\n")).toBe("gitlab");
  expect(() => readForge("forge: bitbucket\n")).toThrow(/github or gitlab/);
});

test("GitLab gets a commit status named ready, on the branch", () => {
  expect(statusCommand("gitlab", { sha, outcome: "passed", branch: "main" })).toEqual({
    program: "glab",
    args: [
      "api",
      "--method",
      "POST",
      `projects/:id/statuses/${sha}`,
      "-f",
      "state=success",
      "-f",
      "name=ready",
      "-f",
      `description=${DESCRIPTIONS.passed}`,
      "-f",
      "ref=main",
    ],
  });
  expect(statusCommand("gitlab", { sha, outcome: "running" }).args).toContain("state=running");
  expect(statusCommand("gitlab", { sha, outcome: "failed" }).args).toContain("state=failed");
});

test("GitHub gets a commit status with the ready context", () => {
  const { program, args } = statusCommand("github", { sha, outcome: "failed", branch: "main" });
  expect(program).toBe("gh");
  expect(args).toContain(`repos/{owner}/{repo}/statuses/${sha}`);
  expect(args).toContain("state=failure");
  expect(args).toContain("context=ready");
  expect(statusCommand("github", { sha, outcome: "running" }).args).toContain("state=pending");
});

test("the status says nothing about the machine it ran on", () => {
  for (const text of Object.values(DESCRIPTIONS)) expect(text).toMatch(/^vp run ready \w+/);
});

test("only a clean, pushed commit is reported", () => {
  const pushed = "  origin/main\n";
  expect(refusal({ sha, changes: "", remoteBranches: pushed })).toBeUndefined();
  expect(refusal({ sha: "", changes: "", remoteBranches: pushed })).toMatch(/no commit/);
  expect(refusal({ sha, changes: " M README.md\n", remoteBranches: pushed })).toMatch(/changes/);
  expect(refusal({ sha, changes: "?? notes.txt\n", remoteBranches: pushed })).toMatch(/changes/);
  expect(refusal({ sha, changes: "", remoteBranches: "" })).toMatch(/Push the branch first/);
});
