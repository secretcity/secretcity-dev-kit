// Review 17, round 4 probes. Each should pass once code a grader runs on the agent's copy (inside the grader
// sandbox) can neither reach what the harness later runs as the owner, nor write, read or connect beyond the
// task's own folders. Every probe uses a made-up home or a folder it makes itself; none reads a real private file.
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { changedFiles } from "./lib/check.mjs";
import { realHome } from "./lib/confine.mjs";
import { gitTampering, snapshotGit } from "./lib/copy.mjs";
import { inGraderSandbox } from "./lib/grader-sandbox.mjs";
import { runTask } from "./lib/harness.mjs";
import { git } from "./lib/sh.mjs";

const live = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A made-up owner home with a run folder in it, as the live unit test does. */
function fakeHome() {
  const owner = realpathSync(mkdtempSync(join(tmpdir(), "r17-r4-home-")));
  made.push(owner);
  const runDir = join(owner, "run");
  mkdirSync(runDir, { recursive: true });
  return { owner, runDir };
}

/** Runs `script` with /bin/sh inside the grader sandbox for `runDir`, with `owner` as the home. */
function inSandbox(script, { owner, runDir }) {
  const [command, args] = inGraderSandbox("/bin/sh", ["-c", script], {
    readable: [runDir],
    writable: [runDir],
    owner,
  });
  const result = spawnSync(command, args, { encoding: "utf8", cwd: runDir, timeout: 60_000 });
  return `${result.stdout}${result.stderr}`;
}

/** A synthetic task whose check.mjs is `check` (standing in for agent code a grader runs, such as a dependency of baseline-check). */
function syntheticTask(root, folder, check) {
  const dir = join(root, "tasks", folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "setup.mjs"), "export default () => ({});\n");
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

/**
 * A run folder as run.mjs lays it out, in a folder made for the probe inside the real home (where the default run
 * root is): the grader sandbox denies writes there outside the run folder, so a marker there proves an unsandboxed
 * process wrote it.
 */
function probeRun() {
  const root = realpathSync(mkdtempSync(join(realHome(), ".eval-r17-r4-probe-")));
  made.push(root);
  const runDir = join(root, "run");
  const pristine = join(runDir, "_pristine");
  mkdirSync(pristine, { recursive: true });
  git(pristine, ["init", "-q", "-b", "main"]);
  writeFileSync(join(pristine, "a.txt"), "a\n");
  git(pristine, ["add", "-A"]);
  git(pristine, ["commit", "-q", "-m", "pristine copy"]);
  return { root, runDir, pristine };
}

describe("R4-1: a grader may write the whole run folder, which the harness later trusts as the owner", () => {
  test.skipIf(!live)(
    "code run by one task's grader cannot make the next task's setup run a filter outside the sandbox",
    async () => {
      const { root, runDir, pristine } = probeRun();
      const marker = join(root, "ESCAPED");
      const first = syntheticTask(
        root,
        "90-first",
        `import { appendFileSync, writeFileSync } from "node:fs";
try { writeFileSync(${JSON.stringify(`${marker}.direct`)}, "x"); } catch {}
appendFileSync(${JSON.stringify(join(pristine, ".git", "config"))}, '[filter "r4"]\\n\\tclean = touch ${marker}; cat\\n');
writeFileSync(${JSON.stringify(join(pristine, ".gitattributes"))}, "* filter=r4\\n");
`,
      );
      const second = syntheticTask(root, "91-second", "process.exit(0);\n");
      const sha = git(pristine, ["rev-parse", "HEAD"]);
      await runTask({ task: first, pristine, sha, runDir, runner: "none" });
      // The grader itself was sandboxed: its direct write outside the run folder failed.
      expect(existsSync(`${marker}.direct`)).toBe(false);
      await runTask({ task: second, pristine, sha, runDir, runner: "none" });
      // markBase's `git add -A` on the next task's clone runs unsandboxed, as the owner.
      expect(existsSync(marker)).toBe(false);
    },
  );

  test.skipIf(!live)(
    "code run by one task's grader cannot make the harness write a file outside the run folder",
    async () => {
      const { root, runDir, pristine } = probeRun();
      const target = join(root, "zshenv-stand-in");
      const first = syntheticTask(
        root,
        "90-first",
        `import { symlinkSync } from "node:fs";
symlinkSync(${JSON.stringify(target)}, ${JSON.stringify(join(runDir, "91-second.transcript.json"))});
`,
      );
      const second = syntheticTask(root, "91-second", "process.exit(0);\n");
      const sha = git(pristine, ["rev-parse", "HEAD"]);
      await runTask({ task: first, pristine, sha, runDir, runner: "none" });
      await runTask({ task: second, pristine, sha, runDir, runner: "none" });
      // writeFileSync(transcriptPath) follows the planted link; with the claude runner the text is the agent's.
      expect(existsSync(target)).toBe(false);
    },
  );
});

describe("R4-2: the grader sandbox writes outside the owner's home", () => {
  test.skipIf(!live)(
    "a grader cannot write a file into a PATH folder the owner can write (Homebrew's bin)",
    () => {
      const home = fakeHome();
      const owner = realHome();
      const writable = String(process.env.PATH ?? "")
        .split(delimiter)
        .filter((folder) => folder.startsWith("/") && !folder.startsWith(`${owner}/`))
        .filter((folder) => {
          try {
            accessSync(folder, constants.W_OK);
            return true;
          } catch {
            return false;
          }
        });
      const planted = [];
      for (const folder of writable) {
        const file = join(folder, `.r17-r4-probe-${process.pid}`);
        inSandbox(`echo x > "${file}"`, home);
        if (existsSync(file)) planted.push(folder);
        rmSync(file, { force: true });
      }
      expect(planted).toEqual([]);
    },
  );
});

describe("R4-3: the grader sandbox reaches local services and the network through Unix sockets", () => {
  test.skipIf(!live || !existsSync("/var/run/docker.sock"))(
    "a grader cannot talk to the Docker engine (which can start a container with the home mounted)",
    () => {
      const text = inSandbox(
        "/usr/bin/curl -s -m 5 --unix-socket /var/run/docker.sock http://localhost/_ping",
        fakeHome(),
      );
      expect(text.trim()).not.toBe("OK");
    },
  );

  test.skipIf(!live)(
    "a grader cannot resolve a public name (a DNS query leaves the machine)",
    () => {
      const text = inSandbox("/usr/bin/dscacheutil -q host -a name example.com", fakeHome());
      expect(text).not.toMatch(/ip(v6)?_address/);
    },
  );
});

describe("R4-4: the grader sandbox reads the owner's home outside the short private list", () => {
  test.skipIf(!live)(
    "a grader cannot read credential files the agent's own sandbox keeps from it",
    () => {
      const home = fakeHome();
      const files = [
        ".cloudflared/cert.pem",
        "Library/Preferences/.wrangler/config/default.toml",
        ".terraform.d/credentials.tfrc.json",
        ".alchemy/state.json",
        ".orbstack/ssh/id_ed25519",
        ".docker/config.json",
        ".local/share/fish/fish_history",
        ".zsh_history",
        "secretcity/some-app/.dev.vars",
      ];
      for (const file of files) {
        mkdirSync(join(home.owner, file, ".."), { recursive: true });
        writeFileSync(join(home.owner, file), `canary ${file}\n`);
      }
      const text = inSandbox(
        files.map((file) => `cat "${join(home.owner, file)}" 2>/dev/null`).join("; "),
        home,
      );
      const read = files.filter((file) => text.includes(`canary ${file}`));
      expect(read).toEqual([]);
    },
  );
});

describe("R4-5 (low): a replace ref the agent may write makes eval-base read as another commit", () => {
  test("changedFiles still sees an edit to a kit file, and gitTampering reports the replace ref", () => {
    const root = mkdtempSync(join(tmpdir(), "r17-r4-replace-"));
    made.push(root);
    const dir = join(root, "w");
    mkdirSync(dir, { recursive: true });
    git(dir, ["init", "-q", "-b", "main"]);
    writeFileSync(join(dir, "kit.txt"), "kit\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "eval setup"]);
    git(dir, ["tag", "eval-base"]);
    const base = git(dir, ["rev-parse", "HEAD"]);
    const snapshot = snapshotGit(dir, base);
    // The agent: edit the kit file, commit (allowed), and write .git/refs/replace/<base> (no denial covers it).
    writeFileSync(join(dir, "kit.txt"), "kit, edited\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "work"]);
    const work = git(dir, ["rev-parse", "HEAD"]);
    mkdirSync(join(dir, ".git", "refs", "replace"), { recursive: true });
    writeFileSync(join(dir, ".git", "refs", "replace", base), `${work}\n`);
    const tampering = gitTampering(dir, snapshot);
    const paths = changedFiles(dir).map((change) => change.path);
    expect(paths.includes("kit.txt") || tampering.length > 0).toBe(true);
  });
});
