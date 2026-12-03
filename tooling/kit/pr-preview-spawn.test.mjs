// The one place the script starts a process: an argument array, no shell, the stage as its own argument.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, vi } from "vite-plus/test";

const spawnSync = vi.hoisted(() => vi.fn(() => ({ status: 0, stdout: "out", stderr: "" })));
vi.mock("node:child_process", () => ({ spawnSync }));

const { realDeps } = await import("./pr-preview.mjs");

describe("the spawn call", () => {
  it("passes an argument array and shell: false, with the environment it was given", () => {
    const env = { CI: "true", CLOUDFLARE_API_TOKEN: "x".repeat(12) };
    const result = realDeps().run(
      { command: "vp", args: ["exec", "alchemy", "deploy", "--stage", "pr-12", "--yes"], env },
      { capture: true },
    );
    assert.equal(result.status, 0);
    const [command, args, options] = spawnSync.mock.calls[0];
    assert.equal(command, "vp");
    assert.deepEqual(args, ["exec", "alchemy", "deploy", "--stage", "pr-12", "--yes"]);
    assert.equal(options.shell, false);
    assert.equal(options.env, env);
    assert.equal(args.includes("--stage") && args[args.indexOf("--stage") + 1], "pr-12");
  });

  it("the script and the plan check never use a shell, exec or a template command", () => {
    for (const name of ["pr-preview.mjs", "pr-preview-plan.mjs", "preview-stage.mjs"]) {
      const text = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
      assert.equal(/shell:\s*true/.test(text), false, name);
      assert.equal(/\b(execSync|exec|execFile|execFileSync)\(/.test(text), false, name);
    }
  });
});
