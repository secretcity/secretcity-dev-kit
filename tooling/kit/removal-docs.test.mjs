// Review 9 round 13 probe: production's D1 databases now carry RemovalPolicy.retain(), so
// `alchemy destroy --stage prod` forgets them and leaves both in the account. The removal steps in
// docs/state.md must say so, not that the destroy removes the database.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("removing a production app, after retain", () => {
  const stack = read("alchemy.run.ts");
  const docs = read("docs/state.md");
  const destroy =
    docs.split("\n").find((line) => line.includes("alchemy destroy --stage prod")) ?? "";

  test("control: production databases are retained by the stack", () => {
    expect(stack).toContain("RemovalPolicy.retain(production)");
    expect(destroy).not.toBe("");
  });

  test("the destroy step does not claim the destroy removes the database", () => {
    expect(destroy).not.toMatch(/removes the Worker, the database/);
  });

  test("the destroy step names both retained databases", () => {
    expect(destroy).toContain("-users-production");
    expect(destroy).toContain("-users-preview");
  });
});
