// Which repository a stack belongs to, recorded once in the retained bucket by `vp run state:bootstrap`
// and read by `vp run infra:apply`. The apply must take this from a place the branch under test
// cannot change: `service.yaml` is in the branch, so a branch could name any repository there. The
// record is written with `If-None-Match: *` and never overwritten; changing it is a person's step
// (delete the object in the dashboard, then bootstrap again).
//
//   meta/repository/<stack>.json   { v: 1, stack, repository: "owner/name", remote: "https://host/owner/name" }
import { Stop, escapeForDisplay } from "./infra-guard.mjs";
import { remoteForms } from "./infra-git.mjs";

export const recordKey = (stack) => `meta/repository/${stack}.json`;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+$/;

/** The https form of the origin URL, which is the one the record keeps. */
export function remoteToRecord(url) {
  return remoteForms(url)[0];
}

/** Reads the record. Resolves `{ repository, remote }`, `undefined` when there is none, or `{ problem }`. */
export async function readRepositoryRecord({ bucket, stack }) {
  const found = await bucket.get(recordKey(stack));
  if (found.error)
    return { problem: `the repository record could not be read (HTTP ${found.status})` };
  if (!found.exists) return undefined;
  try {
    const record = JSON.parse(found.body);
    if (
      record?.v === 1 &&
      record.stack === stack &&
      REPOSITORY.test(record.repository ?? "") &&
      typeof record.remote === "string" &&
      record.remote !== ""
    ) {
      return { repository: record.repository, remote: record.remote };
    }
  } catch {
    // falls through
  }
  return {
    problem: "the repository record in the retained bucket is malformed; a person must repair it",
  };
}

/** True when an existing record says what this checkout says. Throws a Stop when it says something else. */
export function confirmRecordMatches({ existing, stack, repository, remote }) {
  if (
    existing &&
    existing.repository === repository &&
    remoteForms(existing.remote).some((form) => remoteForms(remoteToRecord(remote)).includes(form))
  ) {
    return true;
  }
  throw new Stop(
    `the retained bucket already records ${existing ? `${escapeForDisplay(existing.repository)} (${escapeForDisplay(existing.remote)})` : "another repository"} for this stack, and this checkout says ${escapeForDisplay(repository)}. The record is never overwritten; a person deletes ${recordKey(stack)} in the dashboard if it is wrong`,
  );
}

/**
 * Writes the record if there is none. Resolves `{ state: "created" | "same" }`; throws a Stop when a
 * record exists and says something else (it is never overwritten).
 */
export async function ensureRepositoryRecord({ bucket, stack, repository, remote }) {
  if (!REPOSITORY.test(repository ?? "")) {
    throw new Stop("service.yaml repository is not `owner/name`, so no repository can be recorded");
  }
  const wanted = { v: 1, stack, repository, remote: remoteToRecord(remote) };
  const created = await bucket.put(recordKey(stack), JSON.stringify(wanted), { ifNoneMatch: "*" });
  if (created.ok) return { state: "created" };
  if (!created.preconditionFailed)
    throw new Stop(`the repository record could not be written (HTTP ${created.status})`);
  const existing = await readRepositoryRecord({ bucket, stack });
  if (existing?.problem) throw new Stop(existing.problem);
  confirmRecordMatches({ existing, stack, repository, remote });
  return { state: "same" };
}
