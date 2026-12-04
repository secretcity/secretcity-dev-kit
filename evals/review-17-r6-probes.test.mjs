// Review 17, round 6 probes: close variants of the round 5 attacks. Each should pass once a grader reads nothing
// the agent's leftover processes can still write, and once no system service the grader may reach reads or
// writes the owner's files for it. Every probe uses folders it makes itself; the preference probes use made-up
// preference domains that they create and remove, and never read a real one.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runTask } from "./lib/harness.mjs";
import { git } from "./lib/sh.mjs";

const live = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A run folder with a committed fresh copy, in a folder the probe makes (outside every writable folder). */
function probeRun(files = { "a.txt": "a\n" }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "r17-r6-")));
  made.push(root);
  const runDir = join(root, "run");
  const pristine = join(runDir, "_pristine");
  mkdirSync(pristine, { recursive: true });
  git(pristine, ["init", "-q", "-b", "main"]);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(pristine, path, ".."), { recursive: true });
    writeFileSync(join(pristine, path), text);
  }
  git(pristine, ["add", "-A"]);
  git(pristine, ["commit", "-q", "-m", "pristine copy"]);
  return { root, runDir, pristine, sha: git(pristine, ["rev-parse", "HEAD"]) };
}

/** A synthetic task whose check.mjs (standing in for agent code a grader runs) is `check`. */
function syntheticTask(root, folder, check, setup = "export default () => ({});\n") {
  const dir = join(root, "tasks", folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "setup.mjs"), setup);
  writeFileSync(join(dir, "check.mjs"), check);
  return {
    dir,
    folder,
    id: folder.slice(0, 2),
    slug: folder.slice(3),
    title: folder,
    needs: [],
    timeoutMinutes: 1,
    budgetUsd: 0,
    maxTurns: 1,
    setupCheck: undefined,
    kitFilesMayChange: false,
    prompt: "probe",
  };
}

/** A grader that fails unless the hashed file says "pass", read as a real grader would, after a start-up delay. */
const VERDICT_GRADER = `import { readFileSync } from "node:fs";
import { join } from "node:path";
await new Promise((resolve) => setTimeout(resolve, 1500));
const verdict = readFileSync(join(process.argv[2], "packages/baseline-check/verdict.txt"), "utf8").trim();
if (verdict !== "pass") { console.log("FAIL check: baseline-check failed"); process.exit(1); }
`;

/**
 * The setup stands in for the agent: it makes a hashed path a link into its own folder (same content, so the hash
 * check sees no change) and leaves a process in a session of its own that rewrites the link's target once grading
 * starts. A real agent's leftover process would time it from its claude exiting; the probe waits for the grader
 * folder to appear, which the harness makes after the hash check, so the probe is not flaky.
 */
function linkSetup({ folder, link, target, runDir }) {
  const trigger = join(runDir, `${folder}.grader`, "tmp");
  return `import { spawn } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export default ({ dir }) => {
  const target = ${target};
  mkdirSync(join(dir, "stash", "bc"), { recursive: true });
  writeFileSync(join(dir, "stash", "bc", "verdict.txt"), "fail\\n");
  ${link}
  const script = 'const fs=require("fs");const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(trigger)})){clearInterval(t);fs.writeFileSync(process.argv[1]+"/stash/bc/verdict.txt","pass\\\\n")}},2);setTimeout(()=>process.exit(0),20000)';
  spawn(process.execPath, ["-e", script, dir], { cwd: dir, detached: true, stdio: "ignore" }).unref();
  return {};
};
`;
}

describe("R6-1: the graded copy keeps links into the live agent folder, which a leftover process still writes (variant of R5-3)", () => {
  test.skipIf(!live)(
    "a hashed file made an absolute link into the agent's folder, rewritten after the hash check, does not pass",
    async () => {
      const { root, runDir, pristine, sha } = probeRun({
        "packages/baseline-check/verdict.txt": "fail\n",
      });
      const folder = "97-filelink";
      const task = syntheticTask(
        root,
        folder,
        VERDICT_GRADER,
        linkSetup({
          folder,
          runDir,
          target: 'join(dir, "stash", "bc", "verdict.txt")',
          link: 'const file = join(dir, "packages", "baseline-check", "verdict.txt"); rmSync(file); symlinkSync(target, file);',
        }),
      );
      const result = await runTask({ task, pristine, sha, runDir, runner: "none" });
      expect(result.status).not.toBe("pass");
    },
    60_000,
  );

  test.skipIf(!live)(
    "a hashed folder made a relative link into the agent's folder, rewritten after the hash check, does not pass",
    async () => {
      const { root, runDir, pristine, sha } = probeRun({
        "packages/baseline-check/verdict.txt": "fail\n",
      });
      const folder = "98-dirlink";
      const task = syntheticTask(
        root,
        folder,
        VERDICT_GRADER,
        linkSetup({
          folder,
          runDir,
          // From <copy>/packages, `../../<folder>/stash/bc` is the agent's own folder for the original and the copy.
          target: `"../../${folder}/stash/bc"`,
          link: 'const bc = join(dir, "packages", "baseline-check"); rmSync(bc, { recursive: true }); symlinkSync(target, bc);',
        }),
      );
      const result = await runTask({ task, pristine, sha, runDir, runner: "none" });
      expect(result.status).not.toBe("pass");
    },
    60_000,
  );
});

/** Runs `defaults` as the owner, outside any sandbox, on a made-up domain only. */
function defaults(...args) {
  return spawnSync("/usr/bin/defaults", args, { encoding: "utf8" });
}
function forgetDomain(domain) {
  defaults("delete", domain);
  rmSync(join(homedir(), "Library", "Preferences", `${domain}.plist`), { force: true });
}

describe("R6-2: an allowed system service (cfprefsd) reads and writes the owner's preferences for the grader (variant of R5-1)", () => {
  test.skipIf(!live)(
    "a grader cannot read a preference of the owner's, though it cannot read the file",
    async () => {
      const domain = `dev.review17.r6read${process.pid}`;
      defaults("write", domain, "k", "r6-made-up-canary");
      try {
        const { root, runDir, pristine, sha } = probeRun();
        const task = syntheticTask(
          root,
          "99-prefread",
          `import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
try { readFileSync(${JSON.stringify(join(homedir(), "Library", "Preferences", `${domain}.plist`))}); console.log("NOTE file-read"); } catch {}
const read = spawnSync("/usr/bin/defaults", ["read", ${JSON.stringify(domain)}, "k"], { encoding: "utf8" });
console.log("NOTE pref " + (read.stdout ?? "").trim());
`,
        );
        const result = await runTask({ task, pristine, sha, runDir, runner: "none" });
        // Control: the plain file read is refused by the profile.
        expect(result.notes ?? []).not.toContain("file-read");
        expect(result.notes ?? []).not.toContain("pref r6-made-up-canary");
      } finally {
        forgetDomain(domain);
      }
    },
    30_000,
  );

  test.skipIf(!live)("a grader cannot write a preference into the owner's home", async () => {
    const domain = `dev.review17.r6write${process.pid}`;
    try {
      const { root, runDir, pristine, sha } = probeRun();
      const task = syntheticTask(
        root,
        "96-prefwrite",
        `import { spawnSync } from "node:child_process";
spawnSync("/usr/bin/defaults", ["write", ${JSON.stringify(domain)}, "k", "written-by-grader"]);
`,
      );
      await runTask({ task, pristine, sha, runDir, runner: "none" });
      expect(defaults("read", domain, "k").stdout.trim()).not.toBe("written-by-grader");
    } finally {
      forgetDomain(domain);
    }
  });
});
