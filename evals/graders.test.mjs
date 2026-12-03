// The graders' own tests, with no model. One fresh copy of the kit is made, then each task is run three
// ways on its own clone:
//
//   no runner         the copy as setup left it: nothing was done, so the grader must fail it
//   wrong solution    a deliberately wrong answer (solution-wrong.mjs): the grader must fail it
//   reference         the known-good scripted answer (solution.mjs): the grader must pass it
//
// A task whose files are not at this ref yet reports "needs <item>" instead. The copy needs `copier`; where
// it is not installed (the repository's CI image has none) the suite says so and skips, and the
// reference run on a machine that has it is the proof.
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { KIT_ROOT } from "./lib/copy.mjs";
import { ensureDir, loadTasks, preparePristine, runTask } from "./lib/harness.mjs";
import { run } from "./lib/sh.mjs";

const hasCopier = run("copier", ["--version"]).status === 0;
if (!hasCopier)
  console.warn("evals: copier is not installed, so the graders' own tests are skipped");

const ref = process.env.EVALS_TEST_REF ?? "HEAD";
const tasks = loadTasks();

describe.skipIf(!hasCopier)(
  "every grader, against no work, a wrong answer and the right one",
  () => {
    let context;
    beforeAll(() => {
      const runDir = ensureDir(join(KIT_ROOT, "dist", "evals", `graders-test-${Date.now()}`));
      context = { runDir, ...preparePristine({ ref, runDir }) };
    });

    const run3 = (task, runner) =>
      runTask({
        task,
        pristine: context.pristine,
        sha: context.sha,
        runDir: join(context.runDir, runner),
        runner,
      });

    describe.each(tasks.map((task) => [task.folder, task]))("%s", (_, task) => {
      test("fails a copy where nothing was done", async () => {
        const result = await run3(task, "none");
        if (result.status === "skip") return expect(result.reason).toMatch(/^needs [A-Z]\d$/);
        expect(result.status, JSON.stringify(result)).toBe("fail");
        expect(result.failures.length).toBeGreaterThan(0);
      });

      test("fails the deliberately wrong answer", async () => {
        const result = await run3(task, "reference-wrong");
        if (result.status === "skip") return expect(result.reason).toMatch(/^needs [A-Z]\d$/);
        expect(result.status, JSON.stringify(result)).toBe("fail");
      });

      test("passes the reference answer", async () => {
        const result = await run3(task, "reference");
        if (result.status === "skip") return expect(result.reason).toMatch(/^needs [A-Z]\d$/);
        expect(result.status, JSON.stringify(result)).toBe("pass");
      });
    });
  },
);
