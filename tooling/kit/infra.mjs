// The guarded production path: `vp run infra:plan`, `infra:apply <code>`, `infra:drift` and
// `infra:unlock`. This file wires the real world (git, Cloudflare, Alchemy, the terminal) to the
// commands in infra-plan.mjs, infra-apply.mjs and infra-unlock.mjs, which hold the logic and the
// tests. docs/design/guarded-apply.md is the contract; docs/state.md and docs/delivery.md say how
// to use it.
//
// Credentials: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from the environment, else from the
// ignored `.env` at the repository root. They stay in memory: never printed, never put on a command
// line. Every line this process prints passes through a scrub that removes the token, its SHA-256
// and the derived R2 secret, as a last defence.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ensureOneTimePin,
  findLoginMethod,
  listAllPages,
  teamDomainFrom,
  warpBypassProblem,
  parseDotEnv,
  readManifest,
} from "./deploy-steps.mjs";
import {
  EXIT,
  Stop,
  Usage,
  escapeForDisplay,
  namesProblem,
  readCatalogToolVersions,
  readInstalledToolVersions,
} from "./infra-guard.mjs";
import {
  checkoutNote,
  cloneBranch,
  confirmCheckout,
  makeGit,
  remoteProblem,
} from "./infra-git.mjs";
import { readLock } from "./infra-lock.mjs";
import { STAGE, runApply, runApplyEngine } from "./infra-apply.mjs";
import { parseApplyArguments } from "./infra-guard.mjs";
import { childChannel, runEngineInChild } from "./infra-child.mjs";
import { makeCloneFolder, withoutNodeModulesBin } from "./clone-folder.mjs";
import { exportDocument, exportKeyFor, writeStateExport } from "./infra-export.mjs";
import { runDrift, runPlan, runPlanFromClone } from "./infra-plan.mjs";
import { runUnlock } from "./infra-unlock.mjs";
import { STACKS, takeStackFlag } from "./infra-stacks.mjs";
import { makeEngine } from "./infra-engine.mjs";
import { deriveS3Credentials, makeBucket } from "./r2-s3.mjs";
import { readRepositoryRecord } from "./repository-record.mjs";
import {
  ALCHEMY_PASSED_THROUGH,
  baselineCheckRefusal,
  checkStateStore,
  confirmStoreCurrent,
  exportBucketName,
  loadStateSettings,
  makeReader,
  readExpectedStoreVersion,
} from "./state-store.mjs";

// The terminal reader and the hash are taken at load, so a module imported later cannot swap them:
// a typed confirmation is read from this process's own standard input, and nothing else.
const standardInput = process.stdin;
const makeReadline = createInterface;

const root = fileURLToPath(new URL("../../", import.meta.url));
const API = "https://api.cloudflare.com/client/v4";

const readTextFile = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

const KEPT_ALCHEMY_VARIABLES = new Set(ALCHEMY_PASSED_THROUGH);

/** Builds the real context for one command. `overrides` is for the tests of this file. */
export function makeContext({
  command,
  env = process.env,
  base = root,
  overrides = {},
  stack: stackChoice = STACKS.app,
} = {}) {
  const secrets = new Set();
  const scrub = (text) => {
    let out = String(text);
    for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join("[hidden]");
    return out;
  };
  const out = overrides.out ?? ((line) => console.log(scrub(line)));
  const err = overrides.err ?? ((line) => console.error(scrub(line)));

  const loaded = loadStateSettings({
    root: base,
    env,
    readText: overrides.readText ?? readTextFile,
  });
  if (loaded.accountId) secrets.add(loaded.accountId);
  if (loaded.token) {
    secrets.add(loaded.token);
    secrets.add(createHash("sha256").update(loaded.token).digest("hex"));
  }
  const fetchImpl = overrides.fetchImpl ?? fetch;
  // A global key in `.env` would be read by Alchemy as much as one in the environment.
  const dotEnvText = (overrides.readText ?? readTextFile)(`${base}.env`);
  const dotEnvKeys = dotEnvText === undefined ? {} : parseDotEnv(dotEnvText);
  const checkedEnv = {
    ...Object.fromEntries(
      ["CLOUDFLARE_API_KEY", "CLOUDFLARE_EMAIL"]
        .filter((name) => dotEnvKeys[name])
        .map((name) => [name, dotEnvKeys[name]]),
    ),
    ...env,
  };
  const manifestText = (overrides.readText ?? readTextFile)(`${base}service.yaml`);
  let manifest;
  try {
    manifest = manifestText === undefined ? undefined : readManifest(manifestText);
  } catch {
    manifest = undefined;
  }

  // The app stack is named by service.yaml `id`; every other stack has its name fixed in the list.
  const stackName = stackChoice.fixedName ?? loaded.stack;
  const settings = () => {
    if (loaded.problems.length > 0) {
      throw new Stop(
        `${loaded.problems.join("; ")}.\nPut CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env at the repository root (copy .env.example) or in the environment. docs/first-deploy.md lists the token's permissions.`,
      );
    }
    let catalog;
    try {
      catalog = readCatalogToolVersions(
        (overrides.readText ?? readTextFile)(`${base}pnpm-workspace.yaml`) ?? "",
      );
    } catch {
      catalog = {};
    }
    return {
      stack: stackName,
      stackKey: stackChoice.key,
      folder: stackChoice.folder,
      branch: stackChoice.branch,
      stateStore: loaded.stateStore,
      repository: loaded.repository,
      pinnedAccount:
        stackChoice.key === "reference"
          ? (overrides.readText ?? readTextFile)(
              `${base}apps/reference/production-account.sha256`,
            )?.trim()
          : loaded.pinnedAccount,
      accountId: loaded.accountId,
      tools: { installed: (overrides.installedTools ?? readInstalledToolVersions)(), catalog },
    };
  };
  // Credentials and the stack's inputs reach Alchemy in this process's environment only.
  const prepareEnvironment = () => {
    process.env.CI = "true";
    // BASELINE_CHECK_* is the baseline checker's own; none of it reaches Alchemy (the refusal stops a
    // run that carries it, and this takes it out of the environment Alchemy reads regardless).
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("BASELINE_CHECK_")) delete process.env[name];
    }
    // Alchemy reads these in this process, so any left in the shell could move the plan to another
    // mode, profile or store. The same three survive here as in `alchemyInvocation`.
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("ALCHEMY_") && !KEPT_ALCHEMY_VARIABLES.has(name))
        delete process.env[name];
    }
    process.env.CLOUDFLARE_API_TOKEN = loaded.token;
    process.env.CLOUDFLARE_ACCOUNT_ID = loaded.accountId;
    // Alchemy and the site build read paths from the folder the stack file is in.
    if (stackChoice.folder !== ".") process.chdir(join(base, stackChoice.folder));
  };
  const reader = () => makeReader({ token: loaded.token, fetchImpl });
  const get = async (path) => {
    const response = await fetchImpl(`${API}${path}`, {
      headers: { authorization: `Bearer ${loaded.token}` },
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, ok: response.ok && body.success !== false, body };
  };

  let bucketPromise;
  const bucket = {
    async resolve() {
      bucketPromise ??= (async () => {
        const credentials = await deriveS3Credentials({
          token: loaded.token,
          accountId: loaded.accountId,
          fetchImpl,
        });
        secrets.add(credentials.secretAccessKey);
        return makeBucket({
          accountId: loaded.accountId,
          bucket: exportBucketName(loaded.stateStore?.workerName),
          ...credentials,
          fetchImpl,
        });
      })();
      return bucketPromise;
    },
  };
  // The bucket methods resolve their client on first use, so plan can run when it is not reachable.
  const lazyBucket = Object.fromEntries(
    ["put", "head", "get", "delete"].map((name) => [
      name,
      async (...args) => (await bucket.resolve())[name](...args),
    ]),
  );
  const theBucket = overrides.bucket ?? lazyBucket;

  const engine =
    overrides.engine ??
    (() => {
      const inner = makeEngine({
        entrypoint: join(base, stackChoice.folder, "alchemy.run.ts"),
        stateStore: loaded.stateStore,
        env: { CLOUDFLARE_ACCOUNT_ID: loaded.accountId },
      });
      const guarded =
        (name) =>
        async (...args) => {
          prepareEnvironment();
          return inner[name](...args);
        };
      return {
        plan: guarded("plan"),
        apply: guarded("apply"),
        readState: guarded("readState"),
        scanDrift: guarded("scanDrift"),
        readStandalone: guarded("readStandalone"),
      };
    })();

  /** The account facts the stack needs; reasons name what to fix. Sets the stack's two inputs on success. */
  const inputs = async () => {
    const reasons = [];
    if (manifest === undefined) return { reasons: ["service.yaml could not be read"] };
    if (stackChoice.access) {
      if (manifest.teamDomain === "")
        reasons.push(
          "service.yaml access.teamDomain is empty: set your Zero Trust team domain (https://<team>.cloudflareaccess.com) and commit it through a pull request",
        );
      if (manifest.adminEmails.length === 0)
        reasons.push(
          "service.yaml access.adminEmails is empty: list who administers the app and commit it through a pull request",
        );
    }
    const subdomain = await get(`/accounts/${loaded.accountId}/workers/subdomain`).catch(() => ({
      ok: false,
    }));
    const subdomainName = subdomain.ok ? subdomain.body.result?.subdomain : undefined;
    if (!subdomainName)
      reasons.push(
        "this account has no workers.dev subdomain yet: open Workers & Pages in the dashboard once to choose one",
      );
    let login = { id: "" };
    if (stackChoice.access) {
      const organisation = await get(`/accounts/${loaded.accountId}/access/organizations`).catch(
        () => ({ ok: false }),
      );
      if (!organisation.ok) {
        reasons.push(
          "the account's Access settings could not be read (the token needs Access: Organizations, Identity Providers, and Groups: Read)",
        );
      } else {
        if (
          manifest.teamDomain === "" &&
          teamDomainFrom(organisation.body.result?.auth_domain) === undefined
        ) {
          reasons.push(
            "this account has no Zero Trust team yet: turn on Zero Trust in the dashboard and choose a team name",
          );
        }
        const bypass = warpBypassProblem(organisation.body.result);
        if (bypass) reasons.push(bypass);
      }
      const list = () =>
        listAllPages((page) =>
          get(`/accounts/${loaded.accountId}/access/identity_providers?page=${page}&per_page=50`),
        );
      login =
        manifest.loginMethod === ""
          ? await ensureOneTimePin({ list, create: undefined, confirm: undefined })
          : await findLoginMethod({ name: manifest.loginMethod, list });
      if (login.problem) reasons.push(login.problem);
      else if (login.missing)
        reasons.push(
          "this account has no One-time PIN login method: turn it on in the dashboard (Zero Trust > Settings > Authentication > Login methods > Add new > One-time PIN)",
        );
    }
    if (reasons.length === 0) {
      process.env.CLOUDFLARE_WORKERS_SUBDOMAIN = subdomainName;
      if (stackChoice.access) process.env.KIT_LOGIN_METHOD_ID = login.id;
    }
    return { reasons };
  };

  const session = {};
  const channel = overrides.channel ?? (command.endsWith("-engine") ? childChannel() : undefined);
  const ctx = {
    out,
    err,
    env: checkedEnv,
    stdinIsTTY: overrides.stdinIsTTY ?? process.stdin.isTTY === true,
    stdoutIsTTY: overrides.stdoutIsTTY ?? process.stdout.isTTY === true,
    settings,
    bucket: theBucket,
    engine,
    inputs: overrides.inputs ?? inputs,
    // The clone this process runs from (set from the start message in the engine commands): it must
    // be the commit the parent fetched and still the tip of the branch on the recorded remote.
    checkout:
      overrides.checkout ??
      (() => ({
        commit: confirmCheckout({
          git: makeGit(base),
          remote: session.remote,
          branch: stackChoice.branch,
          expectedCommit: session.commit,
        }).commit,
        label: `origin/${stackChoice.branch}`,
      })),
    checkoutForApply:
      overrides.checkoutForApply ??
      ((expectedRemote, branch) =>
        confirmCheckout({
          git: makeGit(base),
          remote: expectedRemote,
          branch,
          expectedCommit: session.commit,
        })),
    session,
    remoteProblem: overrides.remoteProblem ?? ((url) => remoteProblem(url)),
    tempFolder: overrides.tempFolder ?? (() => makeCloneFolder({ env: process.env })),
    cloneRemote:
      overrides.cloneRemote ??
      (({ remote, branch, folder }) =>
        cloneBranch({ git: makeGit(folder), remote, branch, folder })),
    checkoutNote:
      overrides.checkoutNote ??
      (({ commit, branch }) => checkoutNote({ git: makeGit(base), commit, branch })),
    hasEntry: overrides.hasEntry ?? ((path) => existsSync(path)),
    confirmClone:
      overrides.confirmClone ??
      (({ folder, remote, branch, commit }) =>
        confirmCheckout({ git: makeGit(folder), remote, branch, expectedCommit: commit })),
    removeFolder:
      overrides.removeFolder ?? ((folder) => rmSync(folder, { recursive: true, force: true })),
    storeCheck:
      overrides.storeCheck ??
      (() =>
        checkStateStore({
          reader: reader(),
          accountId: loaded.accountId,
          stateStore: loaded.stateStore,
          expectedVersion: readExpectedStoreVersion(),
        })),
    confirmStore:
      overrides.confirmStore ??
      (() =>
        confirmStoreCurrent({
          reader: reader(),
          accountId: loaded.accountId,
          stateStore: loaded.stateStore,
          expectedVersion: readExpectedStoreVersion(),
        })),
    verifyAccount:
      overrides.verifyAccount ??
      (async () => {
        const account = await get(`/accounts/${loaded.accountId}`).catch(() => ({
          ok: false,
          status: "no answer",
        }));
        return account.ok && account.body.result?.id === loaded.accountId
          ? undefined
          : `the token cannot read the pinned account (HTTP ${account.status}); check the token belongs to it`;
      }),
    recordedRepository:
      overrides.recordedRepository ??
      (async () => readRepositoryRecord({ bucket: theBucket, stack: stackName })),
    readLock:
      overrides.readLock ?? ((stage) => readLock({ bucket: theBucket, stack: stackName, stage })),
    migrations:
      overrides.migrations ??
      (async () => {
        const folder = join(base, stackChoice.folder, "migrations");
        let names = [];
        try {
          names = readdirSync(folder)
            .filter((name) => name.endsWith(".sql"))
            .sort();
        } catch {
          return [];
        }
        return names.map((name) => ({ name, sql: readFileSync(join(folder, name), "utf8") }));
      }),
    // `--ignore-scripts`: the clone's dependencies are installed without running their install scripts.
    installFrozen:
      overrides.installFrozen ??
      ((folder) =>
        // Asynchronous, so a signal is handled while it runs; the checkout's own `node_modules/.bin`
        // is off PATH, so `vp` is the one installed on the machine and not one from the checkout.
        new Promise((resolve) => {
          const child = spawn("vp", ["install", "--frozen-lockfile", "--ignore-scripts"], {
            cwd: folder,
            stdio: ["ignore", 2, 2],
            env: { ...process.env, PATH: withoutNodeModulesBin(process.env.PATH) },
          });
          const stop = () => child.kill("SIGTERM");
          process.once("exit", stop);
          child.on("error", () => resolve(false));
          child.on("exit", (code) => {
            process.off("exit", stop);
            resolve(code === 0);
          });
        })),
    ask:
      overrides.ask ??
      (command === "apply-engine"
        ? (question, options) => channel.ask(question, options)
        : (question, { signal } = {}) =>
            new Promise((resolve) => {
              const prompt = makeReadline({ input: standardInput, output: process.stdout });
              let done = false;
              const end = (answer) => {
                if (done) return;
                done = true;
                signal?.removeEventListener("abort", abandon);
                prompt.close();
                resolve(answer);
              };
              const abandon = () => end("");
              signal?.addEventListener("abort", abandon, { once: true });
              // Ctrl-C or end of input at the prompt is an answer that stops the apply.
              prompt.on("SIGINT", abandon);
              prompt.on("close", abandon);
              prompt.question(question, (answer) => end(answer.trim()));
            })),
    channel,
    applying: () => channel.notify("applying"),
    runEngine:
      overrides.runEngine ??
      (({ folder, engineCommand, stackKey, start }) =>
        runEngineInChild({
          entry: join(folder, "tooling", "kit", "infra.mjs"),
          args: [engineCommand, "--stack", stackKey],
          cwd: folder,
          start,
          ask: (question, options) => ctx.ask(question, options),
          // The credentials come from this checkout's .env or environment; the clone has neither.
          env: {
            ...Object.fromEntries(
              Object.entries(process.env).filter(([name]) => !name.startsWith("BASELINE_CHECK_")),
            ),
            // The clone's own tools, not the checkout's.
            PATH: `${join(folder, "node_modules", ".bin")}:${withoutNodeModulesBin(process.env.PATH)}`,
            CLOUDFLARE_API_TOKEN: loaded.token,
            CLOUDFLARE_ACCOUNT_ID: loaded.accountId,
          },
        })),
    signals: overrides.signals ?? {
      on: (name, fn) => process.on(name, fn),
      off: (name, fn) => process.off(name, fn),
    },
    exitNow: overrides.exitNow ?? ((code) => process.exit(code)),
    clock: overrides.clock ?? Date.now,
    timers: overrides.timers ?? { setInterval, clearInterval },
    host: overrides.host ?? hostname(),
    user: overrides.user ?? userInfo().username,
    pid: overrides.pid ?? process.pid,
    command,
  };
  return ctx;
}

/** `vp run state:export`: a dated export of the stack's state, without the lock and without a code. */
export async function runStateExport(argv, ctx) {
  if (argv.length > 0) throw new Usage("state:export takes no arguments");
  const settings = ctx.settings();
  const names = namesProblem({ stack: settings.stack, stateStore: settings.stateStore });
  if (names) throw new Stop(names);
  const store = await ctx.storeCheck();
  if (store.store !== "current")
    throw new Stop(
      `the state store is ${store.store}${store.reason ? ` (${store.reason})` : ""}; run vp run state:bootstrap`,
    );
  if (store.bucket !== "present")
    throw new Stop(
      `the retained export bucket ${store.bucketName} is ${store.bucket}; run vp run state:bootstrap`,
    );
  const checkout = ctx.checkout();
  const state = await ctx.engine.readStandalone({ stage: "prod" }).catch(() => {
    throw new Stop("the current state could not be read, so it could not be exported");
  });
  const takenAt = new Date(ctx.clock());
  const exported = await writeStateExport({
    bucket: ctx.bucket,
    bucketName: store.bucketName,
    document: exportDocument({
      stack: settings.stack,
      stage: "prod",
      commit: checkout.commit,
      code: null,
      takenAt,
      rows: state.rows,
      output: state.output,
    }),
    key: exportKeyFor({
      stack: settings.stack,
      stage: "prod",
      code: null,
      commit: checkout.commit,
      takenAt,
    }),
  });
  ctx.out(`State exported to ${exported.key}`);
  return EXIT.done;
}

/**
 * The engine commands (`plan-engine`, `drift-engine`, `apply-engine`) are the second half of the
 * guarded commands, run from the clone by the first half. Each refuses to run without the channel
 * the parent opens, so typing one in a shell does nothing. The channel is not authentication:
 * any process that opens it could start one, and docs/design/guarded-apply.md says so.
 */
const engineCommand = (name, run) => async (argv, ctx) => {
  if (argv.length > 0) throw new Usage(`${name} takes no arguments`);
  if (ctx.channel === undefined)
    throw new Stop(
      `${name} runs only as part of the guarded command that starts it, from a clone, with a channel for the confirmations`,
    );
  const start = await ctx.channel.waitForStart();
  ctx.session.commit = start.commit;
  ctx.session.remote = start.remote;
  return run(Array.isArray(start.args) ? start.args : [], ctx);
};

export const runApplyEngineCommand = engineCommand("apply-engine", (args, ctx) => {
  const { code, allowDestroy } = parseApplyArguments(args);
  return runApplyEngine({ code, allowDestroy, stage: STAGE }, ctx);
});

const COMMANDS = {
  plan: (argv, ctx) => runPlanFromClone(argv, ctx, "plan"),
  drift: (argv, ctx) => runPlanFromClone(argv, ctx, "drift"),
  "plan-engine": engineCommand("plan-engine", runPlan),
  "drift-engine": engineCommand("drift-engine", runDrift),
  "apply-engine": runApplyEngineCommand,
  apply: runApply,
  unlock: runUnlock,
  "state-export": runStateExport,
};

/** Runs one command and resolves its exit code. Never throws for a refusal. */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  base = root,
  overrides,
} = {}) {
  const [command, ...given] = argv;
  if (!(command in COMMANDS)) {
    console.error(
      "STOP: usage: node tooling/kit/infra.mjs <plan|apply|drift|unlock|state-export> [arguments]",
    );
    return EXIT.usage;
  }
  // A shell that carries BASELINE_CHECK_* is a checker's. Plan, drift, apply, state-export and the
  // engines refuse it here, before the context reads `.env`, so no credential is loaded at all.
  if (command !== "unlock") {
    const leftover = baselineCheckRefusal(env);
    if (leftover !== "") {
      console.error(`STOP: ${leftover}`);
      return EXIT.stopped;
    }
  }
  // plan and drift force CI=true; apply and unlock refuse a caller that has it, and set it for Alchemy later.
  const forcesCi = ["plan", "drift", "plan-engine", "drift-engine"].includes(command);
  if (forcesCi) process.env.CI = "true";
  let ctx;
  try {
    const { stack, rest } = takeStackFlag(given, base);
    ctx = makeContext({
      stack,
      command,
      env: forcesCi ? { ...env, CI: "true" } : env,
      base,
      overrides,
    });
    return await COMMANDS[command](rest, ctx);
  } catch (error) {
    // Nothing in here may throw or reject: a hostile error (a throwing `name` getter, a revoked
    // Proxy) still ends as a STOP line and exit 3.
    const report = ctx?.err ?? ((line) => console.error(line));
    const safely = (fn, otherwise) => {
      try {
        return fn();
      } catch {
        return otherwise;
      }
    };
    const known = safely(() => error instanceof Usage || error instanceof Stop, false);
    const exit = known ? safely(() => error.exit, EXIT.stopped) : EXIT.stopped;
    try {
      if (known) report(`STOP: ${error.message}`);
      else
        report(
          `STOP: an unexpected error stopped this before anything was applied: ${safely(() => (error instanceof Error ? escapeForDisplay(`${error.name}: ${error.message}`) : "an error"), "an error")}`,
        );
    } catch {
      safely(
        () => console.error("STOP: an error stopped this before anything was applied"),
        undefined,
      );
    }
    return exit;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
  // A child holds an open channel to its parent; closing it lets the process end.
  if (process.connected) process.disconnect();
}
