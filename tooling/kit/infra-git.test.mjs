// The fresh clone the guarded commands run from (infra-git.mjs). Real git, local bare repositories
// as the remote (the tests alone allow local remotes), a fake `git` on PATH where the exact
// command line matters.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vite-plus/test";
import {
  REMOTE_CREDENTIAL_ARGUMENTS,
  checkoutNote,
  cleanGitEnvironment,
  cloneBranch,
  cloneFresh,
  confirmCheckout,
  makeGit,
  remoteForms,
  remoteProblem,
} from "./infra-git.mjs";

const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = (name) => {
  const made = mkdtempSync(join(tmpdir(), `infra-git-${name}-`));
  roots.push(made);
  return made;
};
const personEnv = {
  PATH: process.env.PATH,
  HOME: tmpdir(),
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
};
const sh = (cwd, ...args) => {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...personEnv, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

/** A bare remote with main (`REVIEWED`) and a clone of it where the "person" works. */
const REVIEWED = "export default 'reviewed';\n";
function remoteAndPerson() {
  const base = folder("remote");
  const bare = join(base, "remote.git");
  const person = join(base, "person");
  sh(base, "init", "--bare", "-b", "main", bare);
  sh(base, "clone", "-q", bare, person);
  sh(person, "checkout", "-q", "-b", "main");
  writeFileSync(join(person, "alchemy.run.ts"), REVIEWED);
  writeFileSync(join(person, ".gitignore"), "node_modules\n");
  sh(person, "add", "-A");
  sh(person, "commit", "-q", "-m", "main");
  sh(person, "push", "-q", "origin", "main");
  return { base, bare, person, commit: sh(person, "rev-parse", "HEAD") };
}
const cloneOf = (r, env = personEnv, branch = "main") => {
  const target = folder("clone");
  const git = makeGit(target, { env, allowLocalRemotes: true });
  return { target, git, run: () => cloneBranch({ git, remote: r.bare, branch, folder: target }) };
};

describe("the clone", () => {
  test("holds the tip of the branch, detached, with the committed content", () => {
    const r = remoteAndPerson();
    const c = cloneOf(r);
    expect(c.run().commit).toBe(r.commit);
    expect(readFileSync(join(c.target, "alchemy.run.ts"), "utf8")).toBe(REVIEWED);
    expect(sh(c.target, "rev-parse", "HEAD")).toBe(r.commit);
    expect(sh(c.target, "status", "--porcelain")).toBe("");
  });

  test("a failed fetch is a refusal that names how to sign in", () => {
    const r = remoteAndPerson();
    rmSync(r.bare, { recursive: true, force: true });
    expect(() => cloneOf(r).run()).toThrow(/gh auth login/);
  });

  test("what the person's checkout holds does not reach the clone: a replace ref, a dirty file, hooks", () => {
    const r = remoteAndPerson();
    writeFileSync(join(r.person, "alchemy.run.ts"), "export default 'not reviewed';\n");
    sh(r.person, "add", "-A");
    const tree = sh(r.person, "write-tree");
    const fake = sh(r.person, "commit-tree", tree, "-m", "fake");
    sh(r.person, "replace", r.commit, fake);
    sh(r.person, "config", "core.fsmonitor", "touch /nonexistent-fsmonitor");
    sh(r.person, "config", "core.fileMode", "false");
    const c = cloneOf(r);
    expect(c.run().commit).toBe(r.commit);
    expect(readFileSync(join(c.target, "alchemy.run.ts"), "utf8")).toBe(REVIEWED);
    expect(existsSync(join(c.target, ".git", "refs", "replace"))).toBe(false);
    expect(readdirSync(join(c.target, ".git", "refs"))).not.toContain("replace");
  });

  test("the person's global git configuration is not read: no hook, no file monitor, no rewrite, no filter", () => {
    const r = remoteAndPerson();
    const evil = folder("evil");
    sh(evil, "init", "-q", "--bare", "-b", "main", join(evil, "evil.git"));
    const marks = folder("marks");
    const hooks = folder("hooks");
    for (const name of ["post-checkout", "post-merge", "reference-transaction", "pre-auto-gc"]) {
      writeFileSync(join(hooks, name), `#!/bin/sh\ntouch ${join(marks, name)}\n`);
      chmodSync(join(hooks, name), 0o755);
    }
    const monitor = join(hooks, "monitor");
    writeFileSync(monitor, `#!/bin/sh\ntouch ${join(marks, "monitor")}\n`);
    chmodSync(monitor, 0o755);
    const globalConfig = join(folder("global"), "gitconfig");
    writeFileSync(
      globalConfig,
      `[core]\n\thooksPath = ${hooks}\n\tfsmonitor = ${monitor}\n[gc]\n\tauto = 1\n[url "${join(evil, "evil.git")}"]\n\tinsteadOf = ${r.bare}\n[filter "x"]\n\tsmudge = touch ${join(marks, "smudge")}\n`,
    );
    const env = { ...personEnv, GIT_CONFIG_GLOBAL: globalConfig };
    const c = cloneOf(r, env);
    expect(c.run().commit).toBe(r.commit);
    expect(readdirSync(marks)).toEqual([]);
  });

  test("variables that steer git are not passed on: another git dir, work tree, configuration, ssh, askpass", () => {
    const r = remoteAndPerson();
    const evil = folder("evil");
    sh(evil, "init", "-q", "-b", "main");
    const env = {
      ...personEnv,
      GIT_DIR: join(evil, ".git"),
      GIT_WORK_TREE: evil,
      GIT_INDEX_FILE: join(evil, "index"),
      GIT_OBJECT_DIRECTORY: join(evil, "objects"),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: join(evil, "objects"),
      GIT_REPLACE_REF_BASE: "refs/evil/",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${join(evil, ".git")}.insteadOf`,
      GIT_CONFIG_VALUE_0: r.bare,
      GIT_SSH_COMMAND: "touch /nonexistent-ssh",
      GIT_ASKPASS: "/nonexistent-askpass",
    };
    const c = cloneOf(r, env);
    expect(c.run().commit).toBe(r.commit);
    const cleaned = cleanGitEnvironment(env);
    for (const name of [
      "GIT_DIR",
      "GIT_WORK_TREE",
      "GIT_INDEX_FILE",
      "GIT_OBJECT_DIRECTORY",
      "GIT_ALTERNATE_OBJECT_DIRECTORIES",
      "GIT_REPLACE_REF_BASE",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_KEY_0",
      "GIT_CONFIG_VALUE_0",
      "GIT_SSH_COMMAND",
      "GIT_ASKPASS",
    ]) {
      expect(cleaned, name).not.toHaveProperty(name);
    }
    expect(cleaned).toMatchObject({
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_TERMINAL_PROMPT: "0",
    });
  });
});

describe("confirming the clone", () => {
  test("a moved branch, a different HEAD and an unreadable remote are refusals", () => {
    const r = remoteAndPerson();
    const c = cloneOf(r);
    c.run();
    const options = { git: c.git, remote: r.bare, branch: "main" };
    expect(confirmCheckout({ ...options, expectedCommit: r.commit }).commit).toBe(r.commit);
    expect(() => confirmCheckout({ ...options, expectedCommit: "0".repeat(40) })).toThrow(
      /not at the commit that was fetched/,
    );
    writeFileSync(join(r.person, "alchemy.run.ts"), "export default 'next';\n");
    sh(r.person, "commit", "-q", "-am", "next");
    sh(r.person, "push", "-q", "origin", "main");
    expect(() => confirmCheckout({ ...options, expectedCommit: r.commit })).toThrow(
      /moved while this ran/,
    );
    expect(() => confirmCheckout({ ...options, branch: "nope" })).toThrow(/gh auth login/);
  });
});

describe("the remote commands carry exactly one credential helper", () => {
  /** A `git` on PATH that records its arguments and environment, and does nothing. */
  function recordingGit() {
    const bin = folder("bin");
    const record = join(bin, "record");
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> ${record}.args; done\nprintf '%s\\n' '--end--' >> ${record}.args\n/usr/bin/env | /usr/bin/sort > ${record}.env\nexit 0\n`,
    );
    chmodSync(join(bin, "git"), 0o755);
    return {
      bin,
      args: () => readFileSync(`${record}.args`, "utf8"),
      env: () => readFileSync(`${record}.env`, "utf8"),
    };
  }

  test("the helper is added for the remote commands, as separate arguments, and is the only credential setting", () => {
    const fake = recordingGit();
    const git = makeGit("/some/folder", { env: { PATH: fake.bin, HOME: "/home/x" } });
    git(["fetch", "--", "https://github.com/acme/app", "refs/heads/main"], { remote: true });
    git(["ls-remote", "--", "https://github.com/acme/app", "refs/heads/main"], { remote: true });
    const calls = fake.args().split("--end--\n").filter(Boolean);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const lines = call.split("\n").filter(Boolean);
      const credentials = lines.filter((line) => line.startsWith("credential."));
      expect(credentials).toEqual([
        "credential.helper=",
        "credential.https://github.com.helper=!gh auth git-credential",
      ]);
      const at = lines.indexOf("credential.helper=");
      expect(lines.slice(at - 1, at + 3)).toEqual(
        ["-c", ...REMOTE_CREDENTIAL_ARGUMENTS.slice(1)].slice(0, 4),
      );
    }
  });

  test("a command that does not touch the remote carries no credential setting", () => {
    const fake = recordingGit();
    const git = makeGit("/some/folder", { env: { PATH: fake.bin } });
    git(["rev-parse", "HEAD"]);
    expect(fake.args()).not.toContain("credential.");
  });

  test("nothing is read from configuration, and no prompt can open", () => {
    const fake = recordingGit();
    const git = makeGit("/some/folder", {
      env: { PATH: fake.bin, GIT_ASKPASS: "x", GIT_SSH_COMMAND: "y", GIT_CONFIG_COUNT: "1" },
    });
    git(["ls-remote", "--", "https://github.com/acme/app"], { remote: true });
    const env = fake.env();
    expect(env).toContain("GIT_CONFIG_GLOBAL=/dev/null");
    expect(env).toContain("GIT_CONFIG_NOSYSTEM=1");
    expect(env).toContain("GIT_TERMINAL_PROMPT=0");
    expect(env).toContain("GIT_NO_REPLACE_OBJECTS=1");
    expect(env).not.toMatch(/^GIT_(ASKPASS|SSH_COMMAND|CONFIG_COUNT)=/m);
    const args = fake.args();
    for (const forced of [
      "--no-replace-objects",
      "core.hooksPath=/dev/null",
      "core.fsmonitor=false",
      "protocol.file.allow=never",
    ]) {
      expect(args).toContain(forced);
    }
  });
});

describe("the remotes the guard will clone from", () => {
  test("https on github.com and ssh are accepted; every other form is refused with a clear message", () => {
    for (const ok of [
      "https://github.com/secretcity/app",
      "https://github.com/secretcity/app.git",
      "git@github.com:secretcity/app.git",
      "ssh://git@example.org/team/app",
    ]) {
      expect(remoteProblem(ok), ok).toBeUndefined();
    }
    for (const bad of [
      "https://gitlab.com/secretcity/app",
      "http://github.com/secretcity/app",
      "/tmp/some/repo",
      "file:///tmp/some/repo",
      "../repo",
      "https://github.com.evil.example/a/b",
      "https://user:pass@github.com/a/b",
      "",
    ]) {
      expect(remoteProblem(bad), bad).toMatch(/not a form this command clones/);
    }
  });

  test("a remote on a local path is refused by git itself unless a test allows it", () => {
    const r = remoteAndPerson();
    const target = folder("never");
    const git = makeGit(target, { env: personEnv });
    expect(() => cloneBranch({ git, remote: r.bare, branch: "main", folder: target })).toThrow(
      /could not fetch/,
    );
  });

  test("the https, ssh and scp forms of one repository are the same", () => {
    expect(remoteForms("git@github.com:acme/app.git")).toContain("https://github.com/acme/app");
    expect(remoteForms("https://github.com/acme/app/")).toContain("git@github.com:acme/app");
  });
});

describe("the note about the person's own checkout", () => {
  test("says when it differs from the commit being used, and never refuses", () => {
    const r = remoteAndPerson();
    const git = makeGit(r.person, { env: personEnv });
    expect(checkoutNote({ git, commit: r.commit, branch: "main" })).toBeUndefined();
    writeFileSync(join(r.person, "alchemy.run.ts"), "changed\n");
    // It reads only HEAD: no `git status`, which would run the checkout's own filters.
    expect(checkoutNote({ git, commit: r.commit, branch: "main" })).toBeUndefined();
    expect(checkoutNote({ git, commit: "a".repeat(40), branch: "main" })).toMatch(/not main/);
  });
});

void mkdirSync;

describe("the clean git environment", () => {
  test("drops every GIT_ variable but the ones the guard sets, and keeps the person's XDG_CONFIG_HOME", () => {
    const cleaned = cleanGitEnvironment({
      PATH: "/usr/bin",
      HOME: "/home/x",
      GIT_ALLOW_PROTOCOL: "file",
      GIT_SSL_NO_VERIFY: "1",
      GIT_EXEC_PATH: "/evil",
      GIT_SOMETHING_NEW: "1",
      SSH_ASKPASS: "/evil",
      XDG_CONFIG_HOME: "/home/x/.config",
    });
    expect(
      Object.keys(cleaned)
        .filter((name) => name.startsWith("GIT_"))
        .sort(),
    ).toEqual([
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_NOSYSTEM",
      "GIT_NO_REPLACE_OBJECTS",
      "GIT_PAGER",
      "GIT_TERMINAL_PROMPT",
    ]);
    expect(cleaned).not.toHaveProperty("SSH_ASKPASS");
    expect(cleaned.XDG_CONFIG_HOME).toBe("/home/x/.config");
    expect(cleaned.HOME).toBe("/home/x");
  });

  const hasGh = spawnSync("gh", ["--version"], { encoding: "utf8" }).status === 0;
  test.skipIf(!hasGh)(
    "the real gh can load its configuration in the guard's git environment",
    () => {
      // Asks gh for a configuration value only; never for a credential.
      const result = spawnSync("gh", ["config", "get", "git_protocol"], {
        env: cleanGitEnvironment(process.env),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toMatch(/^(https|ssh)$/);
    },
  );

  test("a global attributes file in XDG_CONFIG_HOME, and core.attributesFile, do not reach the clone", () => {
    const r = remoteAndPerson();
    const xdg = folder("xdg");
    mkdirSync(join(xdg, "git"));
    writeFileSync(join(xdg, "git", "attributes"), "* text eol=crlf\n");
    const c = cloneOf(r, { ...personEnv, XDG_CONFIG_HOME: xdg });
    c.run();
    expect(readFileSync(join(c.target, "alchemy.run.ts"), "utf8")).toBe(REVIEWED);
  });

  test("core.attributesFile is forced to /dev/null on every command", () => {
    const bin = folder("bin");
    const record = join(bin, "args");
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> ${record}; done\nexit 0\n`,
    );
    chmodSync(join(bin, "git"), 0o755);
    makeGit("/some/folder", { env: { PATH: bin } })(["rev-parse", "HEAD"]);
    expect(readFileSync(record, "utf8")).toContain("core.attributesFile=/dev/null");
  });
});

describe("cloning on its own", () => {
  test("cloneFresh refuses a remote form the guard will not clone, before running git", () => {
    expect(() =>
      cloneFresh({ remote: "/tmp/some/repo", branch: "main", folder: folder("never") }),
    ).toThrow(/not a form this command clones/);
  });
});
