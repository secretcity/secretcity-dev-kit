// A small R2 client over the S3-compatible API, for the two things the guarded apply needs that
// Cloudflare's REST API cannot do: a create that fails if the object exists (`If-None-Match: *`)
// and a rewrite that fails if the object changed (`If-Match`). R2 evaluates both atomically
// (https://developers.cloudflare.com/r2/reference/consistency/#conditional-writes).
//
// Credentials are derived from the Cloudflare API token in memory, as Cloudflare documents
// (https://developers.cloudflare.com/r2/api/tokens/): the access key id is the token's id, the
// secret is the SHA-256 of the token. Neither is printed, written or put on a command line.
//
// Requests are signed with AWS Signature Version 4, region `auto`, service `s3`. The client takes
// `fetchImpl`, so every test runs against a fake bucket.
import { createHash, createHmac } from "node:crypto";

const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data, "utf8").digest();

/** Percent-encodes as SigV4 wants: everything except unreserved characters. */
const encodeSegment = (text) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Signs one request. `headers` are the headers that will be sent (lowercase names); all of them
 * are signed. Returns the `authorization` header value. Exported for the AWS test vector.
 */
export function signRequest({
  method,
  host,
  path,
  query = "",
  headers,
  payloadHash,
  amzDate,
  region = "auto",
  service = "s3",
  accessKeyId,
  secretAccessKey,
}) {
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names
    .map((name) => `${name}:${String(headers[name]).trim()}\n`)
    .join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [method, path, query, canonicalHeaders, signedHeaders, payloadHash].join(
    "\n",
  );
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(toSign, "utf8").digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

const amzDateOf = (date) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");

/**
 * The S3 credentials for an API token: its id (from the token verify endpoint) and the SHA-256 of
 * the token. Returns `{ accessKeyId, secretAccessKey }`; throws an error that names no value.
 */
export async function deriveS3Credentials({
  token,
  accountId,
  fetchImpl = fetch,
  base = "https://api.cloudflare.com/client/v4",
  timeoutMs = 30_000,
}) {
  // An account-owned token verifies at the account endpoint, a user token at the user one.
  for (const path of [`/accounts/${accountId}/tokens/verify`, "/user/tokens/verify"]) {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new Error("the Cloudflare token could not be verified (the request failed)");
    }
    const body = await response.json().catch(() => ({}));
    const id = body?.result?.id;
    if (
      response.ok &&
      body.success !== false &&
      body?.result?.status === "active" &&
      typeof id === "string" &&
      id !== ""
    ) {
      return { accessKeyId: id, secretAccessKey: sha256Hex(token) };
    }
  }
  throw new Error(
    "Cloudflare would not verify the API token as active, so no R2 access key can be derived",
  );
}

/**
 * A client for one bucket. Methods resolve plain objects and never throw for an HTTP answer; a
 * network failure or timeout throws an error that carries the status or reason, never a header.
 *
 *   put(key, body, { ifNoneMatch, ifMatch, metadata })  -> { ok, status, etag, preconditionFailed }
 *   head(key)  -> { exists, status, etag, size, lastModified, date, metadata }
 *   get(key)   -> { exists, status, body, etag, lastModified, date }
 *   delete(key) -> { ok, status }
 */
export function makeBucket({
  accountId,
  bucket,
  accessKeyId,
  secretAccessKey,
  fetchImpl = fetch,
  timeoutMs = 30_000,
  clock = () => new Date(),
}) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  async function send(method, key, { body, headers = {} } = {}) {
    const path = `/${encodeSegment(bucket)}/${key.split("/").map(encodeSegment).join("/")}`;
    const payload = body === undefined ? "" : body;
    const payloadHash = sha256Hex(payload);
    const amzDate = amzDateOf(clock());
    const signed = { host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate, ...headers };
    const authorization = signRequest({
      method,
      host,
      path,
      headers: signed,
      payloadHash,
      amzDate,
      accessKeyId,
      secretAccessKey,
    });
    const { host: _host, ...sendHeaders } = signed;
    let response;
    try {
      response = await fetchImpl(`https://${host}${path}`, {
        method,
        headers: { ...sendHeaders, authorization },
        body: body === undefined ? undefined : payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error(
        `the R2 request ${method} failed: ${error instanceof Error ? error.name : "error"}`,
      );
    }
    return response;
  }
  const metadataOf = (response) => {
    const found = {};
    for (const [name, value] of response.headers.entries()) {
      if (name.startsWith("x-amz-meta-")) found[name.slice("x-amz-meta-".length)] = value;
    }
    return found;
  };
  return {
    async put(
      key,
      body,
      { ifNoneMatch, ifMatch, metadata = {}, contentType = "application/json" } = {},
    ) {
      const headers = { "content-type": contentType };
      if (ifNoneMatch) headers["if-none-match"] = ifNoneMatch;
      if (ifMatch) headers["if-match"] = ifMatch;
      for (const [name, value] of Object.entries(metadata))
        headers[`x-amz-meta-${name}`] = String(value);
      const response = await send("PUT", key, { body, headers });
      return {
        ok: response.ok,
        status: response.status,
        etag: response.headers.get("etag") ?? undefined,
        preconditionFailed: response.status === 412,
      };
    },
    async head(key) {
      const response = await send("HEAD", key);
      if (response.status === 404) return { exists: false, status: 404 };
      if (!response.ok) return { exists: false, status: response.status, error: true };
      return {
        exists: true,
        status: response.status,
        etag: response.headers.get("etag") ?? undefined,
        size: Number(response.headers.get("content-length")),
        lastModified: response.headers.get("last-modified") ?? undefined,
        date: response.headers.get("date") ?? undefined,
        metadata: metadataOf(response),
      };
    },
    async get(key) {
      const response = await send("GET", key);
      if (response.status === 404) return { exists: false, status: 404 };
      if (!response.ok) return { exists: false, status: response.status, error: true };
      return {
        exists: true,
        status: response.status,
        body: await response.text(),
        etag: response.headers.get("etag") ?? undefined,
        lastModified: response.headers.get("last-modified") ?? undefined,
        date: response.headers.get("date") ?? undefined,
      };
    },
    async delete(key) {
      const response = await send("DELETE", key);
      return { ok: response.ok || response.status === 404, status: response.status };
    },
  };
}
