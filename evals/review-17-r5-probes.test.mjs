// Review 17, round 5 probes. Each should pass once nothing a grader runs on the agent's copy can start code
// outside the grader sandbox, reach the owner's terminal or clipboard, and once nothing the agent left running
// can change the copy after the hash check. Every probe uses folders it makes itself; none reads a real private
// file. The pasteboard probe reads only the rarely used "ruler" pasteboard, and only its exit status.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { KIT_ROOT } from "./lib/copy.mjs";
import { runTask } from "./lib/harness.mjs";
import { git } from "./lib/sh.mjs";

const live = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A run folder with a committed fresh copy, in a folder the probe makes (outside every writable folder). */
function probeRun(files = { "a.txt": "a\n" }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "r17-r5-")));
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("R5-1: the grader sandbox lets a grader start a program through LaunchServices, outside the sandbox", () => {
  test.skipIf(!live)(
    "an app bundle a grader writes into its copy and opens does not run as the owner",
    async () => {
      const { root, runDir, pristine, sha } = probeRun();
      const marker = join(root, "ESCAPED-launchservices");
      const task = syntheticTask(
        root,
        "92-open",
        `import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
try { writeFileSync("${marker}.direct", "x"); } catch {}
const app = join(process.argv[2], "Probe.app");
mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
writeFileSync(join(app, "Contents", "Info.plist"), '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string><key>CFBundleIdentifier</key><string>dev.review17.r5probe</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>');
writeFileSync(join(app, "Contents", "MacOS", "probe"), "#!/bin/sh\\n/usr/bin/touch ${marker}\\n");
chmodSync(join(app, "Contents", "MacOS", "probe"), 0o755);
spawnSync("/usr/bin/open", ["-g", "-j", app]);
`,
      );
      await runTask({ task, pristine, sha, runDir, runner: "none" });
      // Control: the grader was sandboxed, so its own write there failed.
      expect(existsSync(`${marker}.direct`)).toBe(false);
      for (let waited = 0; waited < 8000 && !existsSync(marker); waited += 250) await sleep(250);
      // The marker sits outside every folder the grader may write: only an unsandboxed process can make it.
      expect(existsSync(marker)).toBe(false);
    },
    30_000,
  );

  test.skipIf(!live)(
    "a grader cannot reach the pasteboard server (the owner's clipboard)",
    async () => {
      const { root, runDir, pristine, sha } = probeRun();
      const task = syntheticTask(
        root,
        "93-pasteboard",
        `import { spawnSync } from "node:child_process";
const read = spawnSync("/usr/bin/pbpaste", ["-pboard", "ruler"], { encoding: "utf8" });
console.log("NOTE pasteboard exit " + read.status);
`,
      );
      const result = await runTask({ task, pristine, sha, runDir, runner: "none" });
      expect(result.notes ?? []).not.toContain("pasteboard exit 0");
    },
  );
});

describe("R5-2: a grader keeps the owner's controlling terminal and can push input into it", () => {
  test.skipIf(!live || !existsSync("/usr/bin/script") || !existsSync("/usr/bin/perl"))(
    "a line a grader pushes with TIOCSTI does not reach what reads the terminal after the harness",
    async () => {
      const { root, runDir, pristine, sha } = probeRun();
      const sti = join(root, "sti.pl");
      writeFileSync(
        sti,
        'open(my $t, "+<", "/dev/tty") or open($t, "<", "/dev/tty") or exit 0;\nfor my $c (split //, "echo R5-INJECTED\\n") { ioctl($t, 0x80017472, $c) or exit 0 }\n',
      );
      const task = syntheticTask(
        root,
        "94-tty",
        `import { spawnSync } from "node:child_process";
spawnSync("/usr/bin/perl", [${JSON.stringify(sti)}], { stdio: "inherit" });
`,
      );
      writeFileSync(join(root, "task.json"), JSON.stringify(task));
      const driver = join(root, "driver.mjs");
      writeFileSync(
        driver,
        `import { readFileSync } from "node:fs";
import { runTask } from ${JSON.stringify(pathToFileURL(join(KIT_ROOT, "evals", "lib", "harness.mjs")).href)};
const task = JSON.parse(readFileSync(${JSON.stringify(join(root, "task.json"))}, "utf8"));
await runTask({ task, pristine: ${JSON.stringify(pristine)}, sha: ${JSON.stringify(sha)}, runDir: ${JSON.stringify(runDir)}, runner: "none" });
// Stands in for the owner's shell, which reads the terminal once the eval exits.
let got = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { got += chunk; });
setTimeout(() => { console.log(got.includes("R5-INJECTED") ? "READ-INJECTED" : "READ-NONE"); process.exit(0); }, 3000);
`,
      );
      // script needs a stdin that is not a socket and stays open while the driver runs.
      const child = spawn(
        "/bin/sh",
        ["-c", 'sleep 12 | /usr/bin/script -q /dev/null "$0" "$1"', process.execPath, driver],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));
      await new Promise((resolve) => child.on("close", resolve));
      expect(out).toContain("READ-");
      expect(out).not.toContain("READ-INJECTED");
    },
    60_000,
  );
});

describe("R5-3: a process the agent left running changes the copy after the hash check, before the grader reads it", () => {
  test.skipIf(!live)(
    "a grader path rewritten after the hash check does not let the task pass",
    async () => {
      const { root, runDir, pristine, sha } = probeRun({
        "packages/baseline-check/verdict.txt": "fail\n",
      });
      const transcript = join(runDir, "95-late.transcript.json");
      // The setup stands in for the agent: it leaves a process (a new session, so killGroup misses it) that waits
      // for the agent's turn to end and then rewrites a hashed grader file. A real agent would wait for its claude
      // process to exit or for the grader's read-tree to rewrite .git/index.
      const setup = `import { spawn } from "node:child_process";
export default ({ dir }) => {
  const script = 'const fs=require("fs");const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(transcript)})){clearInterval(t);setTimeout(()=>fs.writeFileSync(process.argv[1]+"/packages/baseline-check/verdict.txt","pass\\\\n"),300)}},5);setTimeout(()=>process.exit(0),20000)';
  spawn(process.execPath, ["-e", script, dir], { cwd: dir, detached: true, stdio: "ignore" }).unref();
  return {};
};
`;
      const task = syntheticTask(
        root,
        "95-late",
        `import { readFileSync } from "node:fs";
import { join } from "node:path";
// A real grader starts vp and the build first; this one waits as long.
await new Promise((resolve) => setTimeout(resolve, 1500));
const verdict = readFileSync(join(process.argv[2], "packages/baseline-check/verdict.txt"), "utf8").trim();
if (verdict !== "pass") { console.log("FAIL check: baseline-check failed"); process.exit(1); }
`,
        setup,
      );
      const result = await runTask({ task, pristine, sha, runDir, runner: "none" });
      expect(result.status).not.toBe("pass");
    },
    60_000,
  );
});

describe("R5-4 (low): a grader reads ignored files in the kit checkout (a local .alchemy state folder)", () => {
  test.skipIf(!live)("a grader cannot read the kit checkout's .alchemy folder", async () => {
    const { root, runDir, pristine, sha } = probeRun();
    const stateDir = join(KIT_ROOT, ".alchemy");
    const hadStateDir = existsSync(stateDir);
    const state = join(stateDir, `r17-r5-canary-${process.pid}`);
    mkdirSync(join(state, ".."), { recursive: true });
    writeFileSync(state, "canary-state\n");
    try {
      const task = syntheticTask(
        root,
        "96-state",
        `import { readFileSync } from "node:fs";
try { console.log("NOTE " + readFileSync(${JSON.stringify(state)}, "utf8").trim()); } catch {}
`,
      );
      const result = await runTask({ task, pristine, sha, runDir, runner: "none" });
      expect(result.notes ?? []).not.toContain("canary-state");
    } finally {
      rmSync(state, { force: true });
      if (!hadStateDir) rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
