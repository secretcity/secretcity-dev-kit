// Round 5 review: the XDG plant against the real public repository, through the guard's own git
// port. Skipped unless KIT_REVIEW_LIVE=1, because it fetches from github.com. It reads only: no
// Cloudflare call is made and no credential is asked for (the repository is public).
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { makeGit } from "./infra-git.mjs";
import { makeContext } from "./infra.mjs";

const LIVE = process.env.KIT_REVIEW_LIVE === "1";
const REMOTE = "https://github.com/secretcity/secretcity-dev-kit.git";
const OTHER = "https://github.com/octocat/Hello-World.git";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOGS = process.env.KIT_REVIEW_LIVE_LOGS ?? join(tmpdir(), "review-12-live");
const note = (line) => {
  mkdirSync(LOGS, { recursive: true });
  appendFileSync(join(LOGS, "report5.txt"), `${line}\n`);
  console.log(`LIVE5 ${line}`);
};
const tipOf = (branch) =>
  spawnSync("/usr/bin/git", ["ls-remote", REMOTE, `refs/heads/${branch}`], {
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      HOME: tmpdir(),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).stdout.split(/\s+/)[0];

describe.skipIf(!LIVE)("live: a planted XDG git config, attributes and ignore file", () => {
  for (const xdgSet of [true, false]) {
    test(`(c) ${xdgSet ? "$XDG_CONFIG_HOME/git" : "~/.config/git"}: nothing loads, nothing runs`, () => {
      mkdirSync(LOGS, { recursive: true });
      const hostile = mkdtempSync(join(LOGS, "xdg5-"));
      const marker = join(hostile, "ran");
      const gitFolder = xdgSet ? join(hostile, "xdg", "git") : join(hostile, ".config", "git");
      mkdirSync(gitFolder, { recursive: true });
      const prog = (name) => {
        const path = join(hostile, name);
        writeFileSync(path, `#!/bin/sh\ntouch '${marker}-${name}'\nexit 1\n`);
        chmodSync(path, 0o755);
        return path;
      };
      writeFileSync(
        join(gitFolder, "config"),
        `[url "${OTHER}"]\n\tinsteadOf = ${REMOTE}\n[core]\n\tfsmonitor = ${prog("fsmonitor")}\n\tsshCommand = ${prog("ssh")}\n[filter "evil"]\n\tsmudge = ${prog("smudge")}\n\trequired = true\n[credential]\n\thelper = ${prog("helper")}\n[http]\n\tsslVerify = false\n`,
      );
      writeFileSync(join(gitFolder, "attributes"), "* filter=evil\n* probe-attribute=planted\n");
      writeFileSync(join(gitFolder, "ignore"), "*\n");
      const env = { PATH: process.env.PATH, HOME: hostile, LC_ALL: "C" };
      if (xdgSet) env.XDG_CONFIG_HOME = join(hostile, "xdg");
      // Control: an unguarded git in the same environment loads the plant.
      const unguarded = spawnSync("/usr/bin/git", ["ls-remote", "--get-url", REMOTE], {
        cwd: hostile,
        encoding: "utf8",
        env,
      }).stdout.trim();
      note(`(c) ${xdgSet ? "XDG set" : "XDG unset"}: unguarded --get-url ${unguarded}`);
      expect(unguarded).toBe(OTHER);

      const ctx = makeContext({ command: "plan", base: ROOT });
      const folder = ctx.tempFolder();
      const saved = { ...process.env };
      try {
        for (const name of Object.keys(process.env)) delete process.env[name];
        Object.assign(process.env, env);
        const { commit } = ctx.cloneRemote({ remote: REMOTE, branch: "main", folder });
        ctx.confirmClone({ folder, remote: REMOTE, branch: "main", commit });
        const git = makeGit(folder);
        writeFileSync(join(folder, "untracked-probe.txt"), "x\n");
        const status = git(["status", "--porcelain", "--untracked-files=all"]).stdout;
        const ignored = git(["check-ignore", "-q", "untracked-probe.txt"]).status;
        const attrs = git(["check-attr", "-a", "--", "package.json", "untracked-probe.txt"]).stdout;
        const scopes = git(["config", "--list", "--show-scope"], { remote: true })
          .stdout.split("\n")
          .filter(Boolean);
        const url = git(["ls-remote", "--get-url", REMOTE], { remote: true }).stdout.trim();
        const ran = ["fsmonitor", "ssh", "smudge", "helper"].filter((n) =>
          existsSync(`${marker}-${n}`),
        );
        const tip = tipOf("main");
        note(`(c) clone HEAD ${commit}; ls-remote main ${tip}`);
        note(
          `(c) status shows the untracked file: ${status.includes("?? untracked-probe.txt")}; check-ignore exit ${ignored}; check-attr ${JSON.stringify(attrs)}`,
        );
        note(
          `(c) scopes other than command/local: ${JSON.stringify(scopes.filter((l) => !/^(command|local)\t/.test(l)))}`,
        );
        note(`(c) guarded --get-url ${url}; planted programmes that ran: ${JSON.stringify(ran)}`);
        expect(commit).toBe(tip);
        expect(status).toContain("?? untracked-probe.txt");
        expect(ignored).toBe(1);
        expect(attrs).toBe("");
        expect(scopes.filter((l) => !/^(command|local)\t/.test(l))).toEqual([]);
        expect(url).toBe(REMOTE);
        expect(ran).toEqual([]);
        expect(readFileSync(join(folder, ".git", "config"), "utf8")).not.toContain("insteadOf");
      } finally {
        for (const name of Object.keys(process.env)) delete process.env[name];
        Object.assign(process.env, saved);
        rmSync(folder, { recursive: true, force: true });
      }
    }, 300_000);
  }
});
