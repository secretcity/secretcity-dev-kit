// Round 4 review: the live proof of the fresh-clone path against the real public repository.
// Skipped unless KIT_REVIEW_LIVE=1, because it fetches from github.com and installs from the npm
// registry. It reads only: no Cloudflare call is made (the engine is started without a token and
// stops at its settings check), no credential is asked for (the repository is public), and the
// git commands are logged by a wrapper that records their arguments, never a credential.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { cloneParentFolder } from "./clone-folder.mjs";
import { cloneFresh, makeGit } from "./infra-git.mjs";
import { launchInClone } from "./infra-clone.mjs";
import { main, makeContext } from "./infra.mjs";

const LIVE = process.env.KIT_REVIEW_LIVE === "1";
// A placeholder of the length the settings check wants; it is never sent anywhere.
const PLACEHOLDER = "review-placeholder-not-a-token-".padEnd(48, "x");
const REMOTE = "https://github.com/secretcity/secretcity-dev-kit.git";
const REPOSITORY = "secretcity/secretcity-dev-kit";
const PR_BRANCH = "infra/guarded-apply";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOGS = process.env.KIT_REVIEW_LIVE_LOGS ?? join(tmpdir(), "review-12-live");
const GIT_LOG = join(LOGS, "git-argv.log");
const TRACE = join(LOGS, "git-trace.log");
const report = [];
const note = (line) => {
  report.push(line);
  console.log(`LIVE ${line}`);
};
const savedEnv = { ...process.env };

/** git with a clean environment of its own, not through the wrapper. */
function plainGit(args, cwd = tmpdir(), extraEnv = {}) {
  return spawnSync("/usr/bin/git", args, {
    cwd,
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      HOME: tmpdir(),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      ...extraEnv,
    },
  });
}
const tipOf = (branch) =>
  plainGit(["ls-remote", REMOTE, `refs/heads/${branch}`]).stdout.split(/\s+/)[0];
const gitCalls = () =>
  existsSync(GIT_LOG)
    ? readFileSync(GIT_LOG, "utf8")
        .split("\n")
        .filter((l) => l.startsWith("ARGV"))
    : [];
const cloneFolders = () => {
  try {
    return readdirSync(cloneParentFolder()).filter((name) => name.startsWith("kit-infra-"));
  } catch {
    return [];
  }
};

beforeAll(() => {
  if (!LIVE) return;
  mkdirSync(join(LOGS, "bin"), { recursive: true });
  for (const file of [GIT_LOG, TRACE]) writeFileSync(file, "");
  // Logs each git command's arguments and the git variables it was given, then runs the real git
  // with GIT_TRACE (which never prints a credential) into the trace log.
  writeFileSync(
    join(LOGS, "bin", "git"),
    `#!/bin/sh
{ printf 'ARGV'; for a in "$@"; do printf ' [%s]' "$a"; done; printf '\\n'
  printf 'ENV GIT_CONFIG_GLOBAL=%s GIT_CONFIG_NOSYSTEM=%s GIT_NO_REPLACE_OBJECTS=%s GIT_TERMINAL_PROMPT=%s XDG_CONFIG_HOME=%s GIT_CONFIG_SYSTEM=%s GIT_CONFIG_COUNT=%s GIT_TEMPLATE_DIR=%s GIT_DIR=%s GIT_SSL_NO_VERIFY=%s GIT_ALLOW_PROTOCOL=%s\\n' "$GIT_CONFIG_GLOBAL" "$GIT_CONFIG_NOSYSTEM" "$GIT_NO_REPLACE_OBJECTS" "$GIT_TERMINAL_PROMPT" "$XDG_CONFIG_HOME" "$GIT_CONFIG_SYSTEM" "$GIT_CONFIG_COUNT" "$GIT_TEMPLATE_DIR" "$GIT_DIR" "$GIT_SSL_NO_VERIFY" "$GIT_ALLOW_PROTOCOL"
} >> '${GIT_LOG}'
GIT_TRACE='${TRACE}' exec /usr/bin/git "$@"
`,
  );
  chmodSync(join(LOGS, "bin", "git"), 0o755);
  process.env.PATH = `${join(LOGS, "bin")}:${savedEnv.PATH}`;
  for (const name of [
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_KEY",
    "CLOUDFLARE_EMAIL",
  ])
    delete process.env[name];
});
afterAll(() => {
  if (!LIVE) return;
  for (const name of Object.keys(process.env)) if (!(name in savedEnv)) delete process.env[name];
  Object.assign(process.env, savedEnv);
  writeFileSync(join(LOGS, "report.txt"), `${report.join("\n")}\n`);
});

describe.skipIf(!LIVE)("live: the fresh-clone path against the real repository", () => {
  test("(a)(b)(d)(e) the PR branch, end to end through launchInClone and the real ports", async () => {
    const ctx = makeContext({
      command: "plan",
      base: ROOT,
      overrides: { out: (l) => note(`out ${l}`), err: (l) => note(`err ${l}`) },
    });
    const seen = {};
    const realTemp = ctx.tempFolder;
    ctx.tempFolder = () => {
      const made = realTemp();
      const parent = lstatSync(dirname(made));
      seen.folder = made;
      note(`(a) clone folder ${made}`);
      note(
        `(a) parent ${dirname(made)} mode ${(parent.mode & 0o777).toString(8)} uid ${parent.uid} (this process ${process.getuid()}) link ${parent.isSymbolicLink()}`,
      );
      expect(dirname(made)).toBe(join(homedir(), ".cache", "secretcity-kit"));
      expect(parent.mode & 0o777).toBe(0o700);
      expect(parent.uid).toBe(process.getuid());
      return made;
    };
    const realInstall = ctx.installFrozen;
    ctx.installFrozen = async (folder) => {
      const started = Date.now();
      const ok = await realInstall(folder);
      note(
        `(e) vp install --frozen-lockfile --ignore-scripts in the clone: ${ok ? "succeeded" : "FAILED"} in ${Math.round((Date.now() - started) / 1000)} s; node_modules present ${existsSync(join(folder, "node_modules"))}`,
      );
      seen.install = ok;
      return ok;
    };
    const realRun = ctx.runEngine;
    ctx.runEngine = async (options) => {
      const head = plainGit(["rev-parse", "HEAD"], options.folder).stdout.trim();
      const tip = tipOf(PR_BRANCH);
      note(
        `(d) clone HEAD ${head}; ls-remote ${PR_BRANCH} ${tip}; start.commit ${options.start.commit}`,
      );
      seen.head = head;
      seen.tip = tip;
      note(
        `(c) clone .git/config: ${JSON.stringify(readFileSync(join(options.folder, ".git", "config"), "utf8"))}`,
      );
      note(
        `(c) clone hooks folder: ${JSON.stringify(readdirSync(join(options.folder, ".git", "hooks")))}`,
      );
      const probe = join(LOGS, "engine-probe.mjs");
      const saw = join(LOGS, "engine-saw.json");
      rmSync(saw, { force: true });
      writeFileSync(
        probe,
        `import { writeFileSync } from "node:fs";\nif (process.argv.includes("plan-engine")) writeFileSync(${JSON.stringify(saw)}, JSON.stringify({ PATH: process.env.PATH, cwd: process.cwd(), execPath: process.execPath, argv: process.argv.slice(1), token: (process.env.CLOUDFLARE_API_TOKEN ?? "") === "" ? "absent or empty" : "set" }));\n`,
      );
      process.env.NODE_OPTIONS = `--import=${pathToFileURL(probe).href}`;
      try {
        const exit = await realRun(options);
        note(`(8) engine exit ${exit}`);
        return exit;
      } finally {
        delete process.env.NODE_OPTIONS;
        if (existsSync(saw)) {
          seen.engine = JSON.parse(readFileSync(saw, "utf8"));
          note(`(8) engine saw ${JSON.stringify(seen.engine)}`);
        }
      }
    };
    const before = gitCalls().length;
    const exit = await launchInClone(ctx, {
      command: "plan",
      args: [],
      settings: {
        stateStore: { backend: "cloudflare", workerName: "alchemy-state-store" },
        repository: REPOSITORY,
        branch: PR_BRANCH,
        stackKey: "app",
      },
      record: { repository: REPOSITORY, remote: REMOTE },
    });
    const calls = gitCalls().slice(before);
    for (const call of calls) note(`(b) ${call}`);
    note(
      `launchInClone exit ${exit}; clone folder still there afterwards: ${existsSync(seen.folder)}`,
    );
    expect(exit).toBe(3);
    expect(existsSync(seen.folder)).toBe(false);
    expect(seen.install).toBe(true);
    expect(seen.head).toMatch(/^[0-9a-f]{40}$/);
    expect(seen.head).toBe(seen.tip);
    expect(seen.engine.cwd).toBe(seen.folder);
    expect(seen.engine.argv[0]).toBe(join(seen.folder, "tooling", "kit", "infra.mjs"));
    expect(seen.engine.PATH.split(":")[0]).toBe(join(seen.folder, "node_modules", ".bin"));
    expect(
      seen.engine.PATH.split(":")
        .slice(1)
        .filter((p) => /node_modules\/\.bin\/?$/.test(p)),
    ).toEqual([]);
    expect(seen.engine.token).toBe("absent or empty");
    const remoteCalls = calls.filter((c) => c.includes("[fetch]") || c.includes("[ls-remote]"));
    expect(remoteCalls.length).toBeGreaterThanOrEqual(3);
    for (const call of remoteCalls) {
      expect(call).toContain(
        "[-c] [credential.helper=] [-c] [credential.https://github.com.helper=!gh auth git-credential]",
      );
    }
    for (const call of calls.filter((c) => !remoteCalls.includes(c)))
      expect(call).not.toContain("credential");
  }, 900_000);

  test("(d) main: cloneFresh gives the remote's tip; the guard's entry path stops, no guard on main", async () => {
    const folder = makeContext({ command: "plan", base: ROOT }).tempFolder();
    const { commit } = cloneFresh({ remote: REMOTE, branch: "main", folder });
    const tip = tipOf("main");
    note(`(d) main: cloneFresh HEAD ${commit}; ls-remote main ${tip}; folder ${folder}`);
    expect(commit).toBe(tip);
    rmSync(folder, { recursive: true, force: true });

    const lines = [];
    const before = cloneFolders();
    const exit = await main({
      argv: ["plan"],
      base: ROOT,
      env: {
        ...process.env,
        CLOUDFLARE_API_TOKEN: PLACEHOLDER,
        CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
      },
      overrides: {
        out: (l) => lines.push(`out ${l}`),
        err: (l) => lines.push(`err ${l}`),
        recordedRepository: async () => ({ repository: REPOSITORY, remote: REMOTE }),
        runEngine: async () => {
          throw new Error("the engine must not start: main has no guard");
        },
      },
    });
    process.env.CI = savedEnv.CI;
    if (savedEnv.CI === undefined) delete process.env.CI;
    for (const line of lines) note(`(d) main entry: ${line}`);
    note(
      `(d) main entry exit ${exit}; kit-infra folders before ${before.length}, after ${cloneFolders().length}`,
    );
    expect(exit).toBe(3);
    expect(lines.join("\n")).toMatch(/has no tooling\/kit\/infra\.mjs/);
    expect(cloneFolders()).toEqual(before);
  }, 300_000);

  test("(c) a hostile global, XDG, system, template and GIT_CONFIG_* setup changes nothing", () => {
    const ctx = makeContext({ command: "plan", base: ROOT });
    const folder = ctx.tempFolder();
    const hostile = mkdtempSync(join(LOGS, "hostile-"));
    const marker = join(hostile, "ran");
    const other = "https://github.com/octocat/Hello-World.git";
    const sh = (name, body) => {
      writeFileSync(join(hostile, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(hostile, name), 0o755);
      return join(hostile, name);
    };
    mkdirSync(join(hostile, "tpl", "hooks"), { recursive: true });
    for (const hook of [
      "post-checkout",
      "reference-transaction",
      "post-index-change",
      "pre-auto-gc",
    ]) {
      writeFileSync(join(hostile, "tpl", "hooks", hook), `#!/bin/sh\ntouch '${marker}-${hook}'\n`);
      chmodSync(join(hostile, "tpl", "hooks", hook), 0o755);
    }
    writeFileSync(join(hostile, "tpl", "config"), `[url "${other}"]\n\tinsteadOf = ${REMOTE}\n`);
    const smudge = sh("smudge", `touch '${marker}-smudge'; echo swapped`);
    const monitor = sh("monitor", `touch '${marker}-fsmonitor'; exit 1`);
    writeFileSync(join(hostile, "attributes"), "* filter=evil\n");
    const config = `[url "${other}"]\n\tinsteadOf = ${REMOTE}\n[core]\n\tfsmonitor = ${monitor}\n\thooksPath = ${join(hostile, "tpl", "hooks")}\n\tattributesFile = ${join(hostile, "attributes")}\n[filter "evil"]\n\tsmudge = ${smudge}\n\trequired = true\n[init]\n\ttemplateDir = ${join(hostile, "tpl")}\n[http]\n\tsslVerify = false\n`;
    for (const name of ["global", "system", ".gitconfig"])
      writeFileSync(join(hostile, name), config);
    mkdirSync(join(hostile, "xdg", "git"), { recursive: true });
    writeFileSync(join(hostile, "xdg", "git", "config"), config);
    writeFileSync(join(hostile, "xdg", "git", "attributes"), "* filter=evil\n");
    const hostileEnv = {
      HOME: hostile,
      XDG_CONFIG_HOME: join(hostile, "xdg"),
      GIT_CONFIG_GLOBAL: join(hostile, "global"),
      GIT_CONFIG_SYSTEM: join(hostile, "system"),
      GIT_CONFIG_NOSYSTEM: "0",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${other}.insteadOf`,
      GIT_CONFIG_VALUE_0: REMOTE,
      GIT_CONFIG_PARAMETERS: `'core.fsmonitor'='${monitor}'`,
      GIT_TEMPLATE_DIR: join(hostile, "tpl"),
      GIT_SSL_NO_VERIFY: "1",
      GIT_ALLOW_PROTOCOL: "file:ext:https",
    };
    // The plant works on an unguarded git: the URL is rewritten and the global and system files load.
    const unguarded = spawnSync("/usr/bin/git", ["ls-remote", "--get-url", REMOTE], {
      cwd: hostile,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", ...hostileEnv },
    });
    note(`(c) unguarded git ls-remote --get-url: ${unguarded.stdout.trim()}`);
    const unguardedScopes = spawnSync("/usr/bin/git", ["config", "--list", "--show-scope"], {
      cwd: hostile,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", ...hostileEnv },
    });
    note(
      `(c) unguarded scopes seen: ${JSON.stringify([
        ...new Set(
          unguardedScopes.stdout
            .split("\n")
            .filter(Boolean)
            .map((l) => l.split("\t")[0]),
        ),
      ])}`,
    );
    expect(unguarded.stdout.trim()).toBe(other);

    const before = gitCalls().length;
    Object.assign(process.env, hostileEnv);
    let commit;
    let scopes;
    let rewritten;
    try {
      ({ commit } = ctx.cloneRemote({ remote: REMOTE, branch: "main", folder }));
      ctx.confirmClone({ folder, remote: REMOTE, branch: "main", commit });
      const git = makeGit(folder);
      git(["status", "--porcelain"]);
      scopes = git(["config", "--list", "--show-scope", "--show-origin"], { remote: true })
        .stdout.split("\n")
        .filter(Boolean);
      rewritten = git(["ls-remote", "--get-url", REMOTE], { remote: true }).stdout.trim();
    } finally {
      for (const name of Object.keys(hostileEnv)) delete process.env[name];
      Object.assign(
        process.env,
        Object.fromEntries(
          Object.keys(hostileEnv)
            .filter((n) => n in savedEnv)
            .map((n) => [n, savedEnv[n]]),
        ),
      );
    }
    for (const call of gitCalls().slice(before)) note(`(c) ${call}`);
    const envLines = readFileSync(GIT_LOG, "utf8")
      .split("\n")
      .filter((l) => l.startsWith("ENV"))
      .slice(-1);
    note(`(c) what the last guard git saw: ${envLines[0]}`);
    for (const line of scopes) note(`(c) guarded config: ${line}`);
    note(`(c) guarded ls-remote --get-url: ${rewritten}`);
    const tip = tipOf("main");
    const ran = [
      "post-checkout",
      "reference-transaction",
      "post-index-change",
      "pre-auto-gc",
      "smudge",
      "fsmonitor",
    ].filter((n) => existsSync(`${marker}-${n}`));
    note(
      `(c) clone HEAD ${commit}; ls-remote main ${tip}; hostile programmes that ran: ${JSON.stringify(ran)}`,
    );
    const trace = readFileSync(TRACE, "utf8")
      .split("\n")
      .filter((l) => /run_command|exec:/.test(l));
    note(
      `(c) commands git itself started (GIT_TRACE): ${JSON.stringify([...new Set(trace.map((l) => l.replace(/^.*?trace: /, "")))])}`,
    );
    expect(commit).toBe(tip);
    expect(rewritten).toBe(REMOTE);
    expect(ran).toEqual([]);
    expect(scopes.filter((l) => !/^(command|local)\t/.test(l))).toEqual([]);
    expect(readFileSync(join(folder, ".git", "config"), "utf8")).not.toContain("insteadOf");
    rmSync(folder, { recursive: true, force: true });
  }, 300_000);

  test("(e) a drifted package.json, and a drifted lockfile, are refused by the frozen install", async () => {
    const ctx = makeContext({ command: "plan", base: ROOT });
    const folder = ctx.tempFolder();
    try {
      ctx.cloneRemote({ remote: REMOTE, branch: PR_BRANCH, folder });
      const manifestPath = join(folder, "package.json");
      const original = readFileSync(manifestPath, "utf8");
      const manifest = JSON.parse(original);
      manifest.devDependencies = { ...manifest.devDependencies, "left-pad": "1.3.0" };
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      const drifted = await ctx.installFrozen(folder);
      note(
        `(e) frozen install with a package.json the lockfile does not match: ${drifted ? "SUCCEEDED" : "refused"}`,
      );
      writeFileSync(manifestPath, original);
      const lockPath = join(folder, "pnpm-lock.yaml");
      const lock = readFileSync(lockPath, "utf8");
      const changed = lock.replace(/specifier: 2\.0\.0-beta\.85/, "specifier: ^0.0.1");
      expect(changed).not.toBe(lock);
      writeFileSync(lockPath, changed);
      const driftedLock = await ctx.installFrozen(folder);
      note(
        `(e) frozen install with a lockfile edited out of step with package.json: ${driftedLock ? "SUCCEEDED" : "refused"}`,
      );
      expect(drifted).toBe(false);
      expect(driftedLock).toBe(false);
    } finally {
      ctx.removeFolder(folder);
    }
  }, 600_000);

  test("(f) remotes the guard will not clone are refused before git runs or a folder is made", async () => {
    const bad = [
      "https://gitlab.com/secretcity/secretcity-dev-kit.git",
      "https://github.com.evil.example/secretcity/secretcity-dev-kit.git",
      "https://x@github.com/secretcity/secretcity-dev-kit.git",
      "https://x:y@github.com/secretcity/secretcity-dev-kit.git",
      "http://github.com/secretcity/secretcity-dev-kit.git",
      "https://github.com:443/secretcity/secretcity-dev-kit.git",
      "https://github.com/secretcity/secretcity-dev-kit.git?x=1",
      "https://github.com/secretcity/secretcity-dev-kit/../../octocat/Hello-World.git",
      "HTTPS://github.com/secretcity/secretcity-dev-kit.git",
      "file:///tmp/secretcity-dev-kit.git",
      "/tmp/secretcity-dev-kit.git",
      "./secretcity-dev-kit",
      "ext::sh -c touch% /tmp/x",
      "",
    ];
    const empty = mkdtempSync(join(LOGS, "refuse-"));
    const before = gitCalls().length;
    const foldersBefore = cloneFolders();
    for (const remote of bad) {
      let refused;
      try {
        cloneFresh({ remote, branch: "main", folder: empty });
      } catch (error) {
        refused = error;
      }
      note(
        `(f) cloneFresh ${JSON.stringify(remote)}: ${refused?.name ?? "NOT REFUSED"}: ${String(refused?.message).slice(0, 70)}`,
      );
      expect(refused?.name).toBe("Stop");
      const lines = [];
      const exit = await main({
        argv: ["plan"],
        base: ROOT,
        env: {
          ...process.env,
          CLOUDFLARE_API_TOKEN: PLACEHOLDER,
          CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
        },
        overrides: {
          out: (l) => lines.push(l),
          err: (l) => lines.push(l),
          recordedRepository: async () => ({ repository: REPOSITORY, remote }),
          runEngine: async () => {
            throw new Error("must not be reached");
          },
        },
      });
      note(
        `(f) guard entry with recorded remote ${JSON.stringify(remote)}: exit ${exit}: ${lines.join(" | ").slice(0, 90)}`,
      );
      expect(exit).toBe(3);
      expect(lines.join(" ")).toMatch(
        remote === "" ? /no record/ : /is not a form this command clones/,
      );
    }
    process.env.CI = savedEnv.CI;
    if (savedEnv.CI === undefined) delete process.env.CI;
    note(
      `(f) git commands run while refusing: ${gitCalls().length - before}; new kit-infra folders: ${cloneFolders().length - foldersBefore.length}; files in the target folder: ${readdirSync(empty).length}`,
    );
    expect(gitCalls().length).toBe(before);
    expect(cloneFolders()).toEqual(foldersBefore);
    expect(readdirSync(empty)).toEqual([]);
  }, 120_000);
});
