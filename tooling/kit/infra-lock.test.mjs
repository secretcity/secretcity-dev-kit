import { describe, expect, test } from "vite-plus/test";
import { makeFakeBucket } from "./fake-bucket.mjs";
import {
  acquireLock,
  clearStaleLock,
  HEARTBEAT_MS,
  LOST_AFTER_MS,
  lockKey,
  readLock,
  STALE_AFTER_S,
} from "./infra-lock.mjs";

const who = {
  stack: "app",
  stage: "prod",
  commit: "a".repeat(40),
  code: "FSX3-1JKX-TGVQ",
  host: "host-a",
  user: "greg",
  pid: 10,
};
const noTimers = { setInterval: () => 7, clearInterval: () => {} };

function take(bucket, extra = {}) {
  let id = 0;
  return acquireLock({
    bucket,
    ...who,
    clock: () => bucket.time,
    timers: noTimers,
    newLockId: () => `${String(++id).padStart(31, "0")}${extra.suffix ?? "a"}`,
    ...extra,
  });
}

describe("taking the lock", () => {
  test("is a create that fails if the object exists, with a body that names the holder", async () => {
    const bucket = makeFakeBucket();
    const { held, lock } = await take(bucket);
    expect(held).toBe(true);
    expect(bucket.calls[0]).toMatchObject({
      op: "put",
      key: lockKey("app", "prod"),
      ifNoneMatch: "*",
    });
    const body = JSON.parse(bucket.objects.get("locks/app/prod.json").body);
    expect(body).toMatchObject({
      v: 1,
      lockId: lock.lockId,
      stack: "app",
      stage: "prod",
      commit: who.commit,
      code: who.code,
      host: "host-a",
      user: "greg",
      pid: 10,
    });
    expect(lock.lockId).toMatch(/^[0-9a-f]{32}$/);
  });

  test("of two applies racing for it, exactly one proceeds and the other names the holder", async () => {
    const bucket = makeFakeBucket();
    const [first, second] = await Promise.all([
      take(bucket, { suffix: "1" }),
      take(bucket, { suffix: "2" }),
    ]);
    expect([first.held, second.held].sort()).toEqual([false, true]);
    const loser = first.held ? second : first;
    expect(loser.reason).toMatch(
      /another apply holds the lock: held by greg@host-a \(pid 10\), lock id [0-9a]+/,
    );
    expect(loser.reason).toMatch(/live/);
  });

  test("random lock ids are 128 bits and differ", async () => {
    const a = await acquireLock({ bucket: makeFakeBucket(), ...who, timers: noTimers });
    const b = await acquireLock({ bucket: makeFakeBucket(), ...who, timers: noTimers });
    expect(a.lock.lockId).toMatch(/^[0-9a-f]{32}$/);
    expect(a.lock.lockId).not.toBe(b.lock.lockId);
  });

  test("a stale lock is still refused, with its age and the word stale; there is no takeover", async () => {
    const bucket = makeFakeBucket();
    await take(bucket);
    bucket.time += 10 * 60_000;
    const again = await take(bucket, { suffix: "2" });
    expect(again.held).toBe(false);
    expect(again.reason).toMatch(/stale: the holder seems to have stopped/);
    expect(again.reason).toMatch(/last heartbeat 600s ago/);
    expect(bucket.calls.filter((call) => call.op === "delete")).toEqual([]);
  });

  test("a request that fails or an HTTP error means no lock, never a held one", async () => {
    const down = makeFakeBucket();
    down.failWith = () => new Error("the R2 request PUT failed: TimeoutError");
    expect(await take(down)).toMatchObject({ held: false, reason: /TimeoutError/ });
    const denied = makeFakeBucket();
    denied.answer = () => ({ status: 403 });
    expect(await take(denied)).toMatchObject({ held: false, reason: /HTTP 403/ });
  });
});

describe("the heartbeat", () => {
  test("rewrites the object with If-Match on the last ETag, every 20 seconds", async () => {
    const bucket = makeFakeBucket();
    const intervals = [];
    const { lock } = await take(bucket, {
      timers: { setInterval: (fn, ms) => (intervals.push(ms), 1), clearInterval: () => {} },
    });
    expect(intervals).toEqual([HEARTBEAT_MS]);
    const before = bucket.objects.get("locks/app/prod.json").etag;
    bucket.time += 20_000;
    expect(await lock.beat()).toBe(true);
    const put = bucket.calls.filter((call) => call.op === "put").at(-1);
    expect(put.ifMatch).toBe(before);
    expect(bucket.objects.get("locks/app/prod.json").etag).not.toBe(before);
    expect(lock.isLost()).toBe(false);
  });

  test("a 412 means someone else changed or removed it: the lock is lost and onLost is told", async () => {
    const bucket = makeFakeBucket();
    const told = [];
    const { lock } = await take(bucket, { onLost: (why) => told.push(why) });
    bucket.objects.delete("locks/app/prod.json");
    expect(await lock.beat()).toBe(false);
    expect(lock.isLost()).toBe(true);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/changed or removed/);
  });

  test("no confirmed heartbeat for 90 seconds counts as lost too, even when the requests only fail", async () => {
    const bucket = makeFakeBucket();
    const told = [];
    const { lock } = await take(bucket, { onLost: (why) => told.push(why) });
    bucket.failWith = () => new Error("down");
    bucket.time += LOST_AFTER_MS - 1;
    expect(await lock.beat()).toBe(true);
    expect(lock.isLost()).toBe(false);
    bucket.time += 2;
    expect(await lock.beat()).toBe(false);
    expect(lock.isLost()).toBe(true);
    expect(told[0]).toMatch(/90 seconds/);
  });

  test("a lost lock is never released: it is not ours to delete", async () => {
    const bucket = makeFakeBucket();
    const { lock } = await take(bucket);
    bucket.objects.delete("locks/app/prod.json");
    await lock.beat();
    await bucket.put("locks/app/prod.json", JSON.stringify({ lockId: "someone-else" }));
    const result = await lock.release();
    expect(result.released).toBe(false);
    expect(bucket.objects.has("locks/app/prod.json")).toBe(true);
    expect(bucket.calls.filter((call) => call.op === "delete")).toEqual([]);
  });
});

describe("releasing the lock", () => {
  test("reads the holder first and deletes only when the lock id is its own", async () => {
    const bucket = makeFakeBucket();
    const { lock } = await take(bucket);
    expect(await lock.release()).toEqual({ released: true });
    expect(bucket.calls.map((call) => call.op).slice(-2)).toEqual(["get", "delete"]);
    expect(bucket.objects.has("locks/app/prod.json")).toBe(false);
  });

  test("a lock that now belongs to another run is left alone", async () => {
    const bucket = makeFakeBucket();
    const { lock } = await take(bucket);
    bucket.objects.get("locks/app/prod.json").body = JSON.stringify({
      v: 1,
      lockId: "f".repeat(32),
    });
    const result = await lock.release();
    expect(result).toMatchObject({ released: false, reason: /belongs to another run/ });
    expect(bucket.objects.has("locks/app/prod.json")).toBe(true);
    expect(bucket.calls.filter((call) => call.op === "delete")).toEqual([]);
  });

  test("an already-gone lock counts as released; an unreadable or undeletable one does not", async () => {
    const gone = makeFakeBucket();
    const first = await take(gone);
    gone.objects.clear();
    expect(await first.lock.release()).toMatchObject({ released: true, alreadyGone: true });
    const unreadable = makeFakeBucket();
    const second = await take(unreadable);
    unreadable.answer = (op) => (op === "get" ? { status: 500 } : undefined);
    expect(await second.lock.release()).toMatchObject({ released: false, reason: /HTTP 500/ });
    const stuck = makeFakeBucket();
    const third = await take(stuck);
    stuck.answer = (op) => (op === "delete" ? { status: 500 } : undefined);
    expect(await third.lock.release()).toMatchObject({ released: false, reason: /HTTP 500/ });
  });

  test("stop() clears the heartbeat timer", async () => {
    const cleared = [];
    const { lock } = await take(makeFakeBucket(), {
      timers: { setInterval: () => 99, clearInterval: (id) => cleared.push(id) },
    });
    lock.stop();
    expect(cleared).toEqual([99]);
  });
});

describe("clearing a stale lock (infra:unlock)", () => {
  async function heldAndAged(seconds) {
    const bucket = makeFakeBucket();
    const { lock } = await take(bucket);
    bucket.time += seconds * 1000;
    return { bucket, lock };
  }

  test("clears a lock with no heartbeat for more than 120 seconds, given its id", async () => {
    const { bucket, lock } = await heldAndAged(STALE_AFTER_S + 1);
    const result = await clearStaleLock({
      bucket,
      stack: "app",
      stage: "prod",
      lockId: lock.lockId,
    });
    expect(result).toMatchObject({ cleared: true, holder: { host: "host-a" } });
    expect(bucket.objects.has("locks/app/prod.json")).toBe(false);
  });

  test("refuses a live lock, even with the right id", async () => {
    const { bucket, lock } = await heldAndAged(STALE_AFTER_S);
    const result = await clearStaleLock({
      bucket,
      stack: "app",
      stage: "prod",
      lockId: lock.lockId,
    });
    expect(result).toMatchObject({ cleared: false, reason: /not stale/ });
    expect(bucket.objects.has("locks/app/prod.json")).toBe(true);
  });

  test("refuses the wrong id, and prints the holder so the person can check it has stopped", async () => {
    const { bucket } = await heldAndAged(600);
    const result = await clearStaleLock({
      bucket,
      stack: "app",
      stage: "prod",
      lockId: "0".repeat(32),
    });
    expect(result).toMatchObject({
      cleared: false,
      reason: /not the lock's id.*held by greg@host-a/,
    });
    expect(bucket.objects.has("locks/app/prod.json")).toBe(true);
  });

  test("refuses when there is no lock, a malformed id, or an age it cannot tell", async () => {
    const empty = makeFakeBucket();
    expect(
      await clearStaleLock({ bucket: empty, stack: "app", stage: "prod", lockId: "0".repeat(32) }),
    ).toMatchObject({ cleared: false, reason: /no lock/ });
    expect(
      await clearStaleLock({ bucket: empty, stack: "app", stage: "prod", lockId: "nope" }),
    ).toMatchObject({ cleared: false, reason: /32 lowercase/ });
    const { bucket, lock } = await heldAndAged(600);
    const original = bucket.get.bind(bucket);
    bucket.get = async (key) => ({ ...(await original(key)), lastModified: undefined });
    expect(
      await clearStaleLock({ bucket, stack: "app", stage: "prod", lockId: lock.lockId }),
    ).toMatchObject({ cleared: false, reason: /age cannot be told/ });
  });

  test("readLock reports the age from the bucket's own clock, never the local one", async () => {
    const { bucket } = await heldAndAged(45);
    const lock = await readLock({ bucket, stack: "app", stage: "prod" });
    expect(lock).toMatchObject({ exists: true, ageSeconds: 45, stale: false });
  });
});
