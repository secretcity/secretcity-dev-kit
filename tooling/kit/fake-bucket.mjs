// A fake of the bucket client in r2-s3.mjs with R2's conditional-write semantics, for tests: of
// two concurrent `If-None-Match: *` creates exactly one succeeds, and `If-Match` fails when the
// object changed. Time is a number the test moves (`bucket.time`). Not used outside tests.
import { createHash } from "node:crypto";

export function makeFakeBucket({ time = 1_000_000_000_000 } = {}) {
  const objects = new Map();
  let counter = 0;
  const bucket = {
    time,
    objects,
    /** Every call, in order: `{ op, key, ifNoneMatch?, ifMatch? }`. */
    calls: [],
    /** `(op, key) => Error | undefined`: makes a call throw, to test network failures. */
    failWith: undefined,
    /** `(op, key) => { status }`: answers an HTTP error. */
    answer: undefined,
    async put(key, body, { ifNoneMatch, ifMatch, metadata = {} } = {}) {
      bucket.calls.push({ op: "put", key, ifNoneMatch, ifMatch });
      const failure = bucket.failWith?.("put", key);
      if (failure) throw failure;
      const forced = bucket.answer?.("put", key);
      if (forced)
        return { ok: false, status: forced.status, preconditionFailed: forced.status === 412 };
      const existing = objects.get(key);
      if (ifNoneMatch === "*" && existing)
        return { ok: false, status: 412, preconditionFailed: true };
      if (ifMatch !== undefined && (!existing || existing.etag !== ifMatch)) {
        return { ok: false, status: 412, preconditionFailed: true };
      }
      counter += 1;
      const etag = `"${createHash("md5").update(`${counter}:${body}`).digest("hex")}"`;
      objects.set(key, { body, etag, metadata: { ...metadata }, modified: bucket.time });
      return { ok: true, status: 200, etag, preconditionFailed: false };
    },
    async head(key) {
      bucket.calls.push({ op: "head", key });
      const failure = bucket.failWith?.("head", key);
      if (failure) throw failure;
      const forced = bucket.answer?.("head", key);
      if (forced) return { exists: false, status: forced.status, error: true };
      const found = objects.get(key);
      if (!found) return { exists: false, status: 404 };
      return {
        exists: true,
        status: 200,
        etag: found.etag,
        size: Buffer.byteLength(found.body, "utf8"),
        lastModified: new Date(found.modified).toUTCString(),
        date: new Date(bucket.time).toUTCString(),
        metadata: { ...found.metadata },
      };
    },
    async get(key) {
      bucket.calls.push({ op: "get", key });
      const failure = bucket.failWith?.("get", key);
      if (failure) throw failure;
      const forced = bucket.answer?.("get", key);
      if (forced) return { exists: false, status: forced.status, error: true };
      const found = objects.get(key);
      if (!found) return { exists: false, status: 404 };
      return {
        exists: true,
        status: 200,
        body: found.body,
        etag: found.etag,
        lastModified: new Date(found.modified).toUTCString(),
        date: new Date(bucket.time).toUTCString(),
      };
    },
    async delete(key) {
      bucket.calls.push({ op: "delete", key });
      const failure = bucket.failWith?.("delete", key);
      if (failure) throw failure;
      const forced = bucket.answer?.("delete", key);
      if (forced) return { ok: false, status: forced.status };
      objects.delete(key);
      return { ok: true, status: 204 };
    },
  };
  return bucket;
}
