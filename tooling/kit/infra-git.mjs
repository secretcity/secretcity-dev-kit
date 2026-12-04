// How `infra:plan` and `infra:apply` get the code they run: a fresh clone of the recorded remote at
// the fetched branch tip, in a new temporary folder (docs/design/guarded-apply.md, "A fresh clone").
// The person's working copy is not asked to be clean, and its state (git configuration, index, refs
// and files) is not trusted or used. Trusted, stated honestly: the checkout's own guard half, its
// `vp` and `node_modules`, the person's ssh setup and `gh` sign-in. Only the clone's code is run.
//
// Every git command here runs with the person's and the system's git configuration switched off
// (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`), no replacement objects, no hooks, no
// file monitor, no attributes or ignore file, no local transport, and none of the `GIT_*` variables
// that point git at another repository, another object store or other configuration.
// The one thing added back, for the commands that touch the remote, is a fixed credential helper
// for github.com (`gh auth git-credential`), passed as separate arguments and never through a shell.
// ssh remotes use the person's own `~/.ssh`. docs/design/guarded-apply.md says what is trusted.
import { spawnSync } from "node:child_process";
import { Stop, escapeForDisplay } from "./infra-guard.mjs";

/** The credential helper added to every command that talks to the remote, as separate argv entries. */
export const REMOTE_CREDENTIAL_ARGUMENTS = Object.freeze([
  "-c",
  "credential.helper=",
  "-c",
  "credential.https://github.com.helper=!gh auth git-credential",
]);

// Every `GIT_*` variable is dropped (location variables, `GIT_ALLOW_PROTOCOL`, `GIT_SSL_NO_VERIFY`,
// `GIT_CONFIG_*`, ssh and askpass programmes, and any a later git version adds) except the ones the
// guard sets itself, below. `SSH_ASKPASS` goes too.
const GUARD_SETS = Object.freeze({
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_PAGER: "cat",
});

/** The environment every guard git command runs in: the person's, minus every `GIT_*` variable, plus fixed settings. */
export function cleanGitEnvironment(env = process.env) {
  const kept = {};
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("GIT_") && name !== "SSH_ASKPASS") kept[name] = value;
  }
  // HOME and XDG_CONFIG_HOME stay: ssh reads the person's own `~/.ssh` from HOME, and the credential
  // helper (`gh`) keeps its sign-in under XDG_CONFIG_HOME. `GIT_CONFIG_GLOBAL=/dev/null` already
  // replaces both global git files, and `core.attributesFile` and `core.excludesFile` are forced
  // below, so nothing git itself would read from either place is read.
  return { ...kept, ...GUARD_SETS, LC_ALL: "C" };
}

/**
 * A git port for one folder: `git(args, { input, remote }) -> { status, stdout, stderr }`.
 * `remote: true` adds the fixed credential helper. `allowLocalRemotes` is for the tests only, which
 * clone from local folders; the commands the person runs never set it.
 */
export function makeGit(folder, { env = process.env, allowLocalRemotes = false } = {}) {
  const forced = [
    "--no-replace-objects",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.attributesFile=/dev/null",
    "-c",
    "core.excludesFile=/dev/null",
    "-c",
    `protocol.file.allow=${allowLocalRemotes ? "always" : "never"}`,
    "-c",
    "gc.auto=0",
    "-c",
    "maintenance.auto=false",
  ];
  const environment = cleanGitEnvironment(env);
  return (args, { input, remote = false } = {}) => {
    const result = spawnSync(
      "git",
      ["-C", folder, ...forced, ...(remote ? REMOTE_CREDENTIAL_ARGUMENTS : []), ...args],
      { encoding: "utf8", input, env: environment, maxBuffer: 64 * 1024 * 1024 },
    );
    return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
}

/** The ways a remote URL names the same repository: the https, ssh and scp forms of a host path. */
export function remoteForms(url) {
  const text = String(url).trim();
  const match = /^(?:https?:\/\/|ssh:\/\/git@|git@)([^/:]+)[/:](.+?)(?:\.git)?\/?$/.exec(text);
  if (!match) return [text];
  const [, host, path] = match;
  return [`https://${host}/${path}`, `git@${host}:${path}`, `ssh://git@${host}/${path}`];
}

const HTTPS_GITHUB = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(?:\.git)?\/?$/;
const SSH_FORMS = [
  /^git@[A-Za-z0-9.-]+:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(?:\.git)?$/,
  /^ssh:\/\/git@[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(?:\.git)?\/?$/,
];

/** A sentence when the recorded remote is a form the guard will clone from, else `undefined`. */
export function remoteProblem(url, { allowLocalRemotes = false } = {}) {
  if (allowLocalRemotes) return undefined;
  const text = typeof url === "string" ? url.trim() : "";
  if (HTTPS_GITHUB.test(text) || SSH_FORMS.some((form) => form.test(text))) return undefined;
  return `the recorded repository (${escapeForDisplay(String(url))}) is not a form this command clones: use https://github.com/<owner>/<repo> (signed in with gh auth login) or an ssh address (git@host:owner/repo) that your own ssh setup can reach. A public repository on another host over https, a local path and a file URL are refused, because git runs without your git configuration here`;
}

const AUTH_HELP =
  "If the repository is private and is read over https, sign in with: gh auth login (and check gh auth status). For ssh, check that ssh -T <host> works from this terminal.";

/** The 40-hex commit `ls-remote` reports for `refs/heads/<branch>` on `remote`, or undefined. */
function remoteBranchTip({ git, remote, branch }) {
  const listed = git(["ls-remote", "--", remote, `refs/heads/${branch}`], { remote: true });
  if (listed.status !== 0) return undefined;
  const tip = listed.stdout.split(/\s+/)[0] ?? "";
  return /^[0-9a-f]{40}$/.test(tip) ? tip : undefined;
}

/**
 * Fills `folder` (new and empty) with the tip of `branch` on `remote`: init, fetch, `ls-remote` and
 * the fetched commit must agree, then a detached checkout. Resolves `{ commit }` or throws a Stop.
 */
export function cloneBranch({ git, remote, branch, folder }) {
  const init = git(["init", "-q", folder]);
  if (init.status !== 0)
    throw new Stop("a temporary clone could not be started, so nothing was applied");
  const fetched = git(
    ["fetch", "--no-tags", "--quiet", "--depth=1", "--", remote, `refs/heads/${branch}`],
    {
      remote: true,
    },
  );
  if (fetched.status !== 0) {
    throw new Stop(
      `git could not fetch ${branch} from the recorded repository (${escapeForDisplay(remote)}). ${AUTH_HELP}`,
    );
  }
  const fetchedCommit = git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]).stdout.trim();
  const tip = remoteBranchTip({ git, remote, branch });
  if (!/^[0-9a-f]{40}$/.test(fetchedCommit) || tip !== fetchedCommit) {
    throw new Stop(
      `the fetch and ls-remote disagree about ${branch} on the recorded repository, so it cannot be confirmed. Run this again`,
    );
  }
  const checkout = git(["checkout", "-q", "--detach", fetchedCommit]);
  if (checkout.status !== 0)
    throw new Stop("the temporary clone could not be checked out, so nothing was applied");
  return confirmCheckout({ git, remote, branch, expectedCommit: fetchedCommit });
}

/**
 * Confirms the clone is still what it should be: `HEAD` is `expectedCommit` (when given), and the
 * recorded remote still reports that commit as the tip of `branch`. Resolves `{ commit }` or throws a Stop.
 */
export function confirmCheckout({ git, remote, branch, expectedCommit }) {
  const head = git(["rev-parse", "--verify", "HEAD^{commit}"]);
  const commit = head.stdout.trim();
  if (head.status !== 0 || !/^[0-9a-f]{40}$/.test(commit))
    throw new Stop("the clone has no commit to apply");
  if (expectedCommit !== undefined && commit !== expectedCommit)
    throw new Stop("the clone is not at the commit that was fetched, so nothing was applied");
  const tip = remoteBranchTip({ git, remote, branch });
  if (tip === undefined) {
    throw new Stop(
      `git could not read ${branch} on the recorded repository, so it cannot be confirmed. ${AUTH_HELP}`,
    );
  }
  if (tip !== commit) {
    throw new Stop(
      `the clone (${commit.slice(0, 12)}) is not ${branch} on the recorded repository now (${tip.slice(0, 12)}); it moved while this ran. Run this again`,
    );
  }
  return { commit };
}

/**
 * A sentence when the person's own checkout is not at the commit that is being planned or applied,
 * else `undefined`. It is a note, not a refusal, and it reads only `HEAD` (no `git status`, which
 * would run the checkout's own filters): the person's checkout state is never what the guard uses.
 */
export function checkoutNote({ git, commit, branch }) {
  const head = git(["rev-parse", "--verify", "HEAD^{commit}"]);
  const here = head.stdout.trim();
  if (head.status !== 0 || here === "") return undefined;
  if (here !== commit)
    return `your checkout is at ${here.slice(0, 12)}, not ${branch} ${commit.slice(0, 12)}. This runs from a clean clone of ${branch}; the state of your checkout (its configuration, index, refs and files) is not used`;
  return undefined;
}

/**
 * Clones `branch` of `remote` into the empty `folder` on its own, with the real git port and the
 * remote-form check, so the clone path can be exercised without the rest of a command. Resolves
 * `{ commit }` or throws a Stop.
 */
export function cloneFresh({ remote, branch, folder, env = process.env }) {
  const refused = remoteProblem(remote);
  if (refused) throw new Stop(refused);
  return cloneBranch({ git: makeGit(folder, { env }), remote, branch, folder });
}
