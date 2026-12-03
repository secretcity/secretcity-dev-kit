// `vp run state:bootstrap`: the one command that creates or upgrades Alchemy's state store, and
// creates the retained R2 bucket for state exports. A person runs it, once per account, at a
// terminal. docs/state.md says what it makes and why.
//
// It changes the Cloudflare account, so:
//   - it refuses to run when the CI variable is set to anything, and when there is no terminal;
//   - it reads first (the same read-only check as `vp run state:check`), prints exactly what it will
//     create or upgrade, and waits for "yes" to be typed; there is no flag that answers for you;
//   - it never runs from `plan`, `dev`, `check` or `deploy`: those stop and name this command.
//
// The bucket is created straight through the Cloudflare API and is not a resource of any Alchemy
// stack, so `alchemy destroy` on an app cannot remove it. R2 also refuses to delete a bucket that
// still holds objects.
//
// Credentials: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from the environment, else from the
// ignored `.env`. They reach Alchemy in its environment only, never on a command line, never printed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Stop } from "./infra-guard.mjs";
import { STACKS } from "./infra-stacks.mjs";
import { makeGit } from "./infra-git.mjs";
import { deriveS3Credentials, makeBucket } from "./r2-s3.mjs";
import {
  confirmRecordMatches,
  ensureRepositoryRecord,
  readRepositoryRecord,
} from "./repository-record.mjs";
import {
  alchemyInvocation,
  baselineCheckRefusal,
  bootstrapPlan,
  checkExitCode,
  checkReport,
  checkStateStore,
  loadStateSettings,
  makeReader,
  readExpectedStoreVersion,
} from "./state-store.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const API = "https://api.cloudflare.com/client/v4";

const readTextFile = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

async function askInTerminal(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(question)).trim();
  } finally {
    prompt.close();
  }
}

/** Runs Alchemy with the terminal attached; resolves the exit status. */
async function runWithTerminal({ command, args, env }, cwd) {
  return spawnSync(command, args, { cwd, env, stdio: "inherit" }).status;
}

/**
 * The command as a function, so the tests stub every outside call. Returns the exit code: 0 when
 * the store and the bucket are in place at the end (or already were), 1 when it stopped.
 */
/** The stacks that get a repository record: the app's, and the reference site's when it is here. */
function recordStacks(appStack, base) {
  const reference = STACKS.reference;
  const hasReference = existsSync(join(base, reference.folder, "alchemy.run.ts"));
  return hasReference ? [appStack, reference.fixedName] : [appStack];
}

export async function main({
  argv = [],
  env = process.env,
  fetchImpl = fetch,
  readText = readTextFile,
  expectedVersion = readExpectedStoreVersion(),
  isInteractive = process.stdin.isTTY === true && process.stdout.isTTY === true,
  ask = askInTerminal,
  runAlchemy = runWithTerminal,
  out = console.log,
  err = console.error,
  base = root,
  // The retained bucket as an S3 client (r2-s3.mjs); a fake in the tests.
  bucketFor = async (settings, bucketName) =>
    makeBucket({
      accountId: settings.accountId,
      bucket: bucketName,
      ...(await deriveS3Credentials({
        token: settings.token,
        accountId: settings.accountId,
        fetchImpl,
      })),
      fetchImpl,
    }),
  // The URL of this clone's origin remote, which is recorded beside the repository name.
  readOrigin = (folder) => {
    const result = makeGit(folder)(["remote", "get-url", "origin"]);
    return result.status === 0 ? result.stdout.trim() : undefined;
  },
} = {}) {
  const stop = (message) => {
    err(`\nSTOP: ${message}`);
    return 1;
  };

  if (argv.length > 0) return stop("usage: node tooling/kit/state-bootstrap.mjs (no arguments)");
  // Before anything is read: this command is a person's, never a pipeline's.
  if (env.CI !== undefined && env.CI !== "") {
    return stop(
      "the CI variable is set, so this will not run. Creating or upgrading the state store is a person's step: unset CI in a terminal of your own and run `vp run state:bootstrap` there.",
    );
  }
  const leftover = baselineCheckRefusal(env);
  if (leftover !== "") return stop(leftover);
  if (!isInteractive) {
    return stop("this step needs a person at a terminal to type yes; it never runs unattended.");
  }

  const settings = loadStateSettings({ root: base, env, readText });
  if (settings.problems.length > 0) {
    return stop(
      `${settings.problems.join("; ")}.\nPut CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env at the repository root (copy .env.example) or in the environment. docs/first-deploy.md lists the token's permissions.`,
    );
  }
  const reader = makeReader({ token: settings.token, fetchImpl });
  // A failed or timed-out request ends as a STOP line, never a stack trace: `undefined` here.
  const checkNow = async () => {
    try {
      return await checkStateStore({
        reader,
        accountId: settings.accountId,
        stateStore: settings.stateStore,
        expectedVersion,
      });
    } catch {
      return undefined;
    }
  };
  const unreadable =
    "the account could not be read (a request failed or timed out), so nothing is created or changed. Check the network and run this again.";

  out("== Reading the account (nothing is changed yet)");
  const before = await checkNow();
  if (before === undefined) return stop(unreadable);
  for (const line of checkReport(before)) out(line);
  if (before.store === "unknown" || before.bucket === "unknown" || before.bucket === "public") {
    return stop(
      "the state could not be told, so nothing is created or changed. Fix what the line above says, then run this again.",
    );
  }

  // Which repository this stack belongs to goes in the retained bucket, once, so that `infra:apply`
  // can learn it from a place the branch under test cannot change (repository-record.mjs).
  const origin = readOrigin(base);
  if (!origin) {
    return stop(
      "this clone has no origin remote, so the repository this stack belongs to cannot be recorded. Add the remote and run this again.",
    );
  }
  // Each stack has its own record, keyed by its name: the app's, and the reference site's when this
  // clone has it. They name the same repository, but a record is never shared between stacks.
  const stackNames = recordStacks(settings.stack, base);
  let pendingRecords = [...stackNames];
  if (before.bucket === "present") {
    try {
      const bucket = await bucketFor(settings, before.bucketName);
      pendingRecords = [];
      for (const stack of stackNames) {
        const existing = await readRepositoryRecord({ bucket, stack });
        if (existing?.problem) return stop(existing.problem);
        if (existing) {
          // Throws a Stop, before anything changes, when the record names another repository.
          confirmRecordMatches({
            existing,
            stack,
            repository: settings.repository,
            remote: origin,
          });
        } else {
          pendingRecords.push(stack);
        }
      }
    } catch (error) {
      return stop(error instanceof Stop ? error.message : unreadable);
    }
  }
  const needsRecord = pendingRecords.length > 0;
  const recordRepository = async () => {
    try {
      const bucket = await bucketFor(settings, before.bucketName);
      for (const stack of pendingRecords) {
        const recorded = await ensureRepositoryRecord({
          bucket,
          stack,
          repository: settings.repository,
          remote: origin,
        });
        out(
          recorded.state === "created"
            ? `Recorded ${settings.repository} as the repository of ${stack}.`
            : `The repository of ${stack} is already recorded.`,
        );
      }
      return 0;
    } catch (error) {
      return stop(
        error instanceof Stop
          ? error.message
          : "the repository record could not be written (a request failed); run this again.",
      );
    }
  };

  const steps = bootstrapPlan(before, settings.stateStore);
  if (needsRecord) {
    steps.push(
      `record ${settings.repository} as the repository of ${pendingRecords.join(" and ")} in the bucket, never to be overwritten. \`vp run infra:apply\` checks the checkout against it`,
    );
  }
  if (steps.length === 0) {
    out(
      "\nThe state store, the export bucket and the repository record are already in place: nothing to do.",
    );
    return 0;
  }
  out(`\nThis will, in account ...${settings.accountId.slice(-4)}:`);
  steps.forEach((text, index) => out(`  ${index + 1}. ${text}`));
  out("docs/state.md explains the store and the bucket.");
  const answer = await ask("\nType yes to go ahead, anything else to stop: ");
  if (answer !== "yes") return stop("nothing changed.");

  const createsStore = before.store === "missing" || before.store === "outdated";
  if (createsStore && settings.stateStore.backend !== "local") {
    out("\n== Creating or upgrading the state store");
    // Alchemy reads the same service.yaml setting through alchemy.run.ts. Loading that file only
    // declares the stack; nothing in it is planned or created by this step.
    const invocation = alchemyInvocation("bootstrap", {
      env: {
        ...env,
        CLOUDFLARE_API_TOKEN: settings.token,
        CLOUDFLARE_ACCOUNT_ID: settings.accountId,
      },
    });
    const status = await runAlchemy(invocation, base);
    if (status !== 0) {
      return stop(
        `\`alchemy state bootstrap\` failed (exit ${status ?? "signal"}); run this again.`,
      );
    }
  }

  if (before.bucket === "missing") {
    out(`\n== Creating the export bucket ${before.bucketName}`);
    let response;
    try {
      response = await fetchImpl(`${API}/accounts/${settings.accountId}/r2/buckets`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${settings.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: before.bucketName }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return stop(
        "the request to create the export bucket failed or timed out; run `vp run state:check`, then this again.",
      );
    }
    const body = await response.json().catch(() => ({}));
    // 409 means it exists now (made by another run between the read and this call): that is the goal.
    if (!(response.ok && body.success !== false) && response.status !== 409) {
      return stop(
        `the export bucket could not be created (HTTP ${response.status}). The token needs Workers R2 Storage: Edit.`,
      );
    }
  }

  out("\n== Reading the account again");
  const after = await checkNow();
  if (after === undefined) {
    return stop(
      "the changes were made but the account could not be read again (a request failed or timed out); run `vp run state:check`.",
    );
  }
  for (const line of checkReport(after)) out(line);
  if (checkExitCode(after) !== 0) {
    return stop(
      "the account does not read as current after the changes; run `vp run state:check`.",
    );
  }
  if (needsRecord) {
    out("\n== Recording the repository");
    const recordedStatus = await recordRepository();
    if (recordedStatus !== 0) return recordedStatus;
  }
  out("\nDONE: the state store and the export bucket are in place.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main({ argv: process.argv.slice(2) });
}
