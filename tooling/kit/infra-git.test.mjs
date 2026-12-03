// Every case of the "repository" table in docs/design/guarded-apply.md, against real temporary
// repositories. A bare repository stands in for the remote.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vite-plus/test";
import {
  checkCheckoutForApply,
  describeCheckoutForPlan,
  makeGit,
  remoteForms,
  sameRemote,
} from "./infra-git.mjs";

const roots = [];
const env = {
  PATH: process.env.PATH,
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
};
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function sh(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A remote with one commit on main, and a clone of it. */
function repos() {
  const base = mkdtempSync(join(tmpdir(), "infra-git-"));
  roots.push(base);
  const remote = join(base, "remote.git");
  const work = join(base, "work");
  mkdirSync(work);
  sh(base, "init", "--bare", "-b", "main", remote);
  sh(work, "init", "-b", "main");
  writeFileSync(join(work, "a.txt"), "one\n");
  writeFileSync(join(work, ".gitignore"), "node_modules\n.env\n");
  writeFileSync(join(work, "run.sh"), "#!/bin/sh\n");
  chmodSync(join(work, "run.sh"), 0o755);
  sh(work, "add", "-A");
  sh(work, "commit", "-m", "first");
  sh(work, "remote", "add", "origin", remote);
  sh(work, "push", "-u", "origin", "main");
  const git = makeGit(work, env);
  return {
    base,
    remote,
    work,
    git,
    check: (expected = remote) =>
      checkCheckoutForApply({ git, root: work, expectedRemote: expected }),
    commit: (message = "next") => {
      writeFileSync(join(work, "b.txt"), `${message}\n`);
      sh(work, "add", "-A");
      sh(work, "commit", "-m", message);
      return sh(work, "rev-parse", "HEAD");
    },
  };
}

const refusesWith = (run, pattern) => {
  let error;
  try {
    run();
  } catch (thrown) {
    error = thrown;
  }
  expect(error, "expected a refusal").toBeDefined();
  expect(error.name).toBe("Stop");
  expect(error.exit).toBe(3);
  expect(error.message).toMatch(pattern);
};

describe("a clean checkout at origin/main", () => {
  test("is accepted and gives the commit", () => {
    const r = repos();
    expect(r.check()).toEqual({ commit: sh(r.work, "rev-parse", "HEAD") });
  });

  test("a detached HEAD at the right commit is accepted: the guard binds the commit, not a name", () => {
    const r = repos();
    sh(r.work, "checkout", "--detach", "HEAD");
    expect(r.check().commit).toBe(sh(r.work, "rev-parse", "origin/main"));
  });

  test("files hidden by a committed .gitignore (node_modules, .env) are fine", () => {
    const r = repos();
    mkdirSync(join(r.work, "node_modules"));
    writeFileSync(join(r.work, "node_modules", "x.js"), "x");
    writeFileSync(join(r.work, ".env"), "SECRET=1");
    expect(r.check().commit).toBeDefined();
  });
});

describe("a dirty tree", () => {
  test("a modified tracked file", () => {
    const r = repos();
    writeFileSync(join(r.work, "a.txt"), "changed\n");
    refusesWith(() => r.check(), /uncommitted changes \(a\.txt\)/);
  });
  test("a staged change", () => {
    const r = repos();
    writeFileSync(join(r.work, "a.txt"), "changed\n");
    sh(r.work, "add", "a.txt");
    refusesWith(() => r.check(), /uncommitted changes/);
  });
  test("a deleted tracked file", () => {
    const r = repos();
    rmSync(join(r.work, "a.txt"));
    refusesWith(() => r.check(), /uncommitted changes/);
  });
  test("a mode change", () => {
    const r = repos();
    chmodSync(join(r.work, "run.sh"), 0o644);
    refusesWith(() => r.check(), /uncommitted changes \(run\.sh\)/);
  });
});

describe("untracked and hidden files", () => {
  test("a new file not matched by a committed .gitignore", () => {
    const r = repos();
    writeFileSync(join(r.work, "new.txt"), "x");
    refusesWith(() => r.check(), /untracked files \(new\.txt\)/);
  });
  test("a file hidden only by .git/info/exclude still counts", () => {
    const r = repos();
    writeFileSync(join(r.work, ".git", "info", "exclude"), "sneaky.txt\n");
    writeFileSync(join(r.work, "sneaky.txt"), "x");
    expect(sh(r.work, "status", "--porcelain")).toBe("");
    refusesWith(() => r.check(), /untracked files \(sneaky\.txt\)/);
  });
  test("a file hidden only by the global excludes file still counts", () => {
    const r = repos();
    const global = join(r.base, "global-ignore");
    writeFileSync(global, "hidden-by-global.txt\n");
    const withGlobal = { ...env, GIT_CONFIG_GLOBAL: join(r.base, "gitconfig") };
    writeFileSync(join(r.base, "gitconfig"), `[core]\n\texcludesFile = ${global}\n`);
    writeFileSync(join(r.work, "hidden-by-global.txt"), "x");
    const git = makeGit(r.work, withGlobal);
    expect(
      spawnSync("git", ["status", "--porcelain"], {
        cwd: r.work,
        env: withGlobal,
        encoding: "utf8",
      }).stdout,
    ).toBe("");
    refusesWith(
      () => checkCheckoutForApply({ git, root: r.work, expectedRemote: r.remote }),
      /hidden-by-global\.txt/,
    );
  });
  test("an untracked .gitignore that hides its own folder does not hide it from the check", () => {
    const r = repos();
    mkdirSync(join(r.work, "planted"));
    writeFileSync(join(r.work, "planted", ".gitignore"), "*\n");
    writeFileSync(join(r.work, "planted", "payload.js"), "x");
    expect(sh(r.work, "status", "--porcelain")).toBe("");
    refusesWith(() => r.check(), /not a committed \.gitignore|untracked/);
  });
  test("a tracked file marked assume-unchanged, or skip-worktree", () => {
    const one = repos();
    sh(one.work, "update-index", "--assume-unchanged", "a.txt");
    writeFileSync(join(one.work, "a.txt"), "changed\n");
    refusesWith(() => one.check(), /hidden from git.*a\.txt/);
    const two = repos();
    sh(two.work, "update-index", "--skip-worktree", "a.txt");
    writeFileSync(join(two.work, "a.txt"), "changed\n");
    refusesWith(() => two.check(), /hidden from git.*a\.txt/);
  });
});

describe("HEAD against origin/main", () => {
  test("ahead: one local commit", () => {
    const r = repos();
    r.commit("local");
    refusesWith(() => r.check(), /ahead of origin\/main/);
  });
  test("behind: HEAD is origin/main~1", () => {
    const r = repos();
    r.commit("second");
    sh(r.work, "push", "origin", "main");
    sh(r.work, "reset", "--hard", "HEAD~1");
    refusesWith(() => r.check(), /behind origin\/main: run git pull/);
  });
  test("diverged: each has a commit the other lacks", () => {
    const r = repos();
    r.commit("mine");
    sh(r.work, "push", "origin", "main");
    sh(r.work, "reset", "--hard", "HEAD~1");
    r.commit("different");
    refusesWith(() => r.check(), /diverged from origin\/main/);
  });
  test("a fetch that fails refuses: origin/main cannot be confirmed", () => {
    const r = repos();
    renameSync(r.remote, `${r.remote}.gone`);
    refusesWith(() => r.check(), /fetch of main failed.*cannot be confirmed/);
  });
});

describe("the origin must be the recorded repository", () => {
  test("a fork, another path, a lookalike owner and another host are refused before any fetch", () => {
    const r = repos();
    const wrong = [
      [join(r.base, "fork.git"), r.remote],
      ["https://github.com/secretclty/kit", "https://github.com/secretcity/kit"],
      ["https://gitlab.com/secretcity/kit", "https://github.com/secretcity/kit"],
      ["https://github.com/secretcity/kit-fork", "https://github.com/secretcity/kit"],
    ];
    for (const [origin, expected] of wrong) {
      sh(r.work, "remote", "set-url", "origin", origin);
      refusesWith(
        () => r.check(expected),
        /origin is not the repository this stack was bootstrapped for/,
      );
    }
  });
  test("an insteadOf rewrite to another remote is refused too", () => {
    const r = repos();
    const fork = join(r.base, "fork.git");
    sh(r.base, "init", "--bare", "-b", "main", fork);
    sh(r.work, "config", `url.${fork}.insteadOf`, r.remote);
    expect(sh(r.work, "remote", "get-url", "origin")).toBe(fork);
    refusesWith(() => r.check(), /origin is not the repository/);
  });
  test("a push URL that differs is refused", () => {
    const r = repos();
    sh(r.work, "remote", "set-url", "--push", "origin", join(r.base, "elsewhere.git"));
    refusesWith(() => r.check(), /origin is not the repository/);
  });
  test("the https, ssh and scp forms of one repository are the same", () => {
    const urls = [
      "https://github.com/secretcity/kit.git",
      "https://github.com/secretcity/kit",
      "git@github.com:secretcity/kit.git",
      "ssh://git@github.com/secretcity/kit",
    ];
    for (const a of urls) for (const b of urls) expect(sameRemote(a, b), `${a} ${b}`).toBe(true);
    expect(sameRemote("git@github.com:secretcity/kit", "git@github.com:secretcity/kit2")).toBe(
      false,
    );
    expect(remoteForms("/some/path.git")).toEqual(["/some/path.git"]);
  });
});

describe("not a repository", () => {
  test("a folder outside any work tree is refused", () => {
    const base = mkdtempSync(join(tmpdir(), "infra-git-none-"));
    roots.push(base);
    const git = makeGit(base, env);
    refusesWith(
      () => checkCheckoutForApply({ git, root: base, expectedRemote: "x" }),
      /not a git work tree/,
    );
  });
  test("a scripts folder that is not the top of its work tree is refused", () => {
    const r = repos();
    mkdirSync(join(r.work, "sub"));
    const git = makeGit(join(r.work, "sub"), env);
    refusesWith(
      () => checkCheckoutForApply({ git, root: join(r.work, "sub"), expectedRemote: r.remote }),
      /not at the top of a git work tree/,
    );
  });
});

describe("what infra:plan reads, without fetching", () => {
  test("labels a clean checkout at the remote ref, a different commit, and uncommitted changes", () => {
    const r = repos();
    expect(describeCheckoutForPlan({ git: r.git, root: r.work })).toMatchObject({
      label: "origin/main",
      dirty: [],
      untracked: [],
    });
    r.commit("local");
    expect(describeCheckoutForPlan({ git: r.git, root: r.work }).label).toBe("not origin/main");
    writeFileSync(join(r.work, "a.txt"), "changed\n");
    const dirty = describeCheckoutForPlan({ git: r.git, root: r.work });
    expect(dirty.label).toBe("uncommitted changes");
    expect(dirty.dirty).toEqual(["a.txt"]);
    writeFileSync(join(r.work, "new.txt"), "x");
    expect(describeCheckoutForPlan({ git: r.git, root: r.work }).untracked).toEqual(["new.txt"]);
  });
  test("it makes no fetch, so it leaves the repository as it was", () => {
    const r = repos();
    const calls = [];
    const git = (args, options) => (calls.push(args[0]), r.git(args, options));
    describeCheckoutForPlan({ git, root: r.work });
    expect(calls).not.toContain("fetch");
  });
});
