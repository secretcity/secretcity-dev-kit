// The apply lock. Alchemy's Cloudflare state store has no lock (docs/design/guarded-apply.md,
// finding 1), so the kit keeps one object per stack and stage in the retained export bucket,
// `locks/<stack>/<stage>.json`, created with `If-None-Match: *`. R2 evaluates that atomically: of
// two concurrent creates, one succeeds and the other gets 412.
//
//   - A heartbeat rewrites the object every 20 seconds with `If-Match: <last ETag>`. A 412 means
//     someone else changed or removed it: the lock is lost. No confirmed heartbeat for 90 seconds
//     counts as lost too.
//   - There is no automatic takeover. A lock whose last write is more than 120 seconds old is only
//     reported as stale; a person clears it with `vp run infra:unlock`.
//   - Only the run's own lock is ever deleted: release and unlock read the holder first and check
//     its lockId.
//
// The bucket is the client of r2-s3.mjs (or a fake with the same methods). The clock is only used
// for the run's own heartbeat deadline; staleness compares R2's own `Last-Modified` with R2's own
// `Date`, so no local clock is trusted.
import { randomBytes } from "node:crypto";
import { escapeForDisplay } from "./infra-guard.mjs";

export const HEARTBEAT_MS = 20_000;
export const LOST_AFTER_MS = 90_000;
export const STALE_AFTER_S = 120;

export const lockKey = (stack, stage) => `locks/${stack}/${stage}.json`;
const LOCK_ID = /^[0-9a-f]{32}$/;
export const isLockId = (text) => typeof text === "string" && LOCK_ID.test(text);

/** Reads the lock object: `{ exists: false }`, `{ error }` or the holder with its age. */
export async function readLock({ bucket, stack, stage }) {
  const found = await bucket.get(lockKey(stack, stage));
  if (found.error) return { error: `the lock could not be read (HTTP ${found.status})` };
  if (!found.exists) return { exists: false };
  let holder;
  try {
    holder = JSON.parse(found.body);
  } catch {
    holder = undefined;
  }
  const modified = Date.parse(found.lastModified ?? "");
  const now = Date.parse(found.date ?? "");
  const ageSeconds =
    Number.isFinite(modified) && Number.isFinite(now)
      ? Math.max(0, Math.round((now - modified) / 1000))
      : undefined;
  return {
    exists: true,
    holder: holder !== null && typeof holder === "object" ? holder : undefined,
    etag: found.etag,
    ageSeconds,
    // An age that cannot be told is treated as live: the unlock refuses when it is not sure.
    stale: ageSeconds !== undefined && ageSeconds > STALE_AFTER_S,
  };
}

/** One line a person reads about a lock someone else holds. */
export function describeHolder(lock) {
  const holder = lock.holder ?? {};
  const text = (value) =>
    typeof value === "string" ? value.replace(/[^\x20-\x7e]/g, "?").slice(0, 80) : "?";
  const age =
    lock.ageSeconds === undefined ? "age unknown" : `last heartbeat ${lock.ageSeconds}s ago`;
  const state = lock.stale ? "stale: the holder seems to have stopped" : "live";
  return `held by ${text(holder.user)}@${text(holder.host)} (pid ${Number.isInteger(holder.pid) ? holder.pid : "?"}), lock id ${text(holder.lockId)}, ${age}, ${state}`;
}

/**
 * Takes the lock. Resolves `{ held: true, lock }` or `{ held: false, reason, other? }`. The lock has
 * `lockId`, `beat()` (one heartbeat, also what the interval calls), `isLost()`, `release()` and
 * `stop()` (stops the heartbeat only).
 *
 * `timers` is `{ setInterval, clearInterval }` and `clock` is `() => number`, both injectable.
 */
export async function acquireLock({
  bucket,
  stack,
  stage,
  commit,
  code,
  host,
  user,
  pid,
  clock = Date.now,
  timers = { setInterval, clearInterval },
  newLockId = () => randomBytes(16).toString("hex"),
  onLost = () => {},
}) {
  const key = lockKey(stack, stage);
  const lockId = newLockId();
  const body = {
    v: 1,
    lockId,
    stack,
    stage,
    commit,
    code,
    host,
    user,
    pid,
    acquiredAt: new Date(clock()).toISOString(),
  };
  let created;
  try {
    created = await bucket.put(key, JSON.stringify(body), { ifNoneMatch: "*" });
  } catch (error) {
    return {
      held: false,
      reason: error instanceof Error ? error.message : "the lock request failed",
    };
  }
  if (!created.ok) {
    if (!created.preconditionFailed) {
      return { held: false, reason: `the lock could not be taken (HTTP ${created.status})` };
    }
    const other = await readLock({ bucket, stack, stage }).catch(() => ({
      error: "the holder could not be read",
    }));
    return {
      held: false,
      reason: other.exists
        ? `another apply holds the lock: ${describeHolder(other)}`
        : (other.error ?? "the lock was held a moment ago and is gone; run this again"),
      other,
    };
  }

  let etag = created.etag;
  let lastConfirmed = clock();
  let lost = false;
  let timer;
  const markLost = (why) => {
    if (lost) return;
    lost = true;
    if (timer !== undefined) timers.clearInterval(timer);
    onLost(why);
  };
  const lock = {
    lockId,
    async beat() {
      if (lost) return false;
      try {
        const result = await bucket.put(key, JSON.stringify(body), { ifMatch: etag });
        if (result.ok) {
          etag = result.etag;
          lastConfirmed = clock();
          return true;
        }
        if (result.preconditionFailed) markLost("someone else changed or removed the lock");
      } catch {
        // A failed heartbeat is not yet a lost lock: the deadline decides.
      }
      if (clock() - lastConfirmed > LOST_AFTER_MS)
        markLost("no heartbeat was confirmed for 90 seconds");
      return !lost;
    },
    isLost() {
      if (!lost && clock() - lastConfirmed > LOST_AFTER_MS)
        markLost("no heartbeat was confirmed for 90 seconds");
      return lost;
    },
    stop() {
      if (timer !== undefined) timers.clearInterval(timer);
      timer = undefined;
    },
    /** Deletes the lock only if its lockId is this run's. Resolves `{ released }` or `{ released: false, reason }`. */
    async release() {
      lock.stop();
      if (lost)
        return { released: false, reason: "the lock was lost, so it is not ours to delete" };
      let current;
      try {
        current = await readLock({ bucket, stack, stage });
      } catch (error) {
        return {
          released: false,
          reason:
            error instanceof Error ? escapeForDisplay(error.message) : "the lock could not be read",
        };
      }
      if (current.error) return { released: false, reason: current.error };
      if (!current.exists) return { released: true, alreadyGone: true };
      if (current.holder?.lockId !== lockId) {
        return {
          released: false,
          reason: "the lock now belongs to another run, so it was not deleted",
        };
      }
      try {
        const deleted = await bucket.delete(key);
        return deleted.ok
          ? { released: true }
          : { released: false, reason: `the lock could not be deleted (HTTP ${deleted.status})` };
      } catch (error) {
        return {
          released: false,
          reason:
            error instanceof Error
              ? escapeForDisplay(error.message)
              : "the lock could not be deleted",
        };
      }
    },
  };
  timer = timers.setInterval(() => {
    void lock.beat();
  }, HEARTBEAT_MS);
  timer?.unref?.();
  return { held: true, lock };
}

/**
 * Clears a stale lock for `infra:unlock`. Refuses when the id does not match, when the lock is not
 * old enough, or when its age cannot be told. There is no force. Resolves `{ cleared }` or `{ cleared: false, reason }`.
 */
export async function clearStaleLock({ bucket, stack, stage, lockId }) {
  if (!isLockId(lockId))
    return { cleared: false, reason: "the lock id is 32 lowercase hexadecimal characters" };
  const current = await readLock({ bucket, stack, stage });
  if (current.error) return { cleared: false, reason: current.error };
  if (!current.exists) return { cleared: false, reason: "there is no lock to clear" };
  if (current.holder?.lockId !== lockId) {
    return {
      cleared: false,
      reason: `that is not the lock's id; the lock is ${describeHolder(current)}`,
    };
  }
  if (!current.stale) {
    return {
      cleared: false,
      reason: `the lock is not stale (${current.ageSeconds === undefined ? "its age cannot be told" : `last heartbeat ${current.ageSeconds}s ago`}; it takes more than ${STALE_AFTER_S}s with no heartbeat). Wait, and check the holder has stopped`,
    };
  }
  const deleted = await bucket.delete(lockKey(stack, stage));
  return deleted.ok
    ? { cleared: true, holder: current.holder }
    : { cleared: false, reason: `the lock could not be deleted (HTTP ${deleted.status})` };
}
