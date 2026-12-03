import { createHash } from "node:crypto";
import { describe, expect, test } from "vite-plus/test";
import { deriveS3Credentials, makeBucket, signRequest } from "./r2-s3.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "t0ken-".padEnd(48, "x");
const sha = (text) => createHash("sha256").update(text).digest("hex");

describe("SigV4 signing", () => {
  test("matches AWS's published get-vanilla test vector", () => {
    const authorization = signRequest({
      method: "GET",
      host: "example.amazonaws.com",
      path: "/",
      headers: { host: "example.amazonaws.com", "x-amz-date": "20150830T123600Z" },
      payloadHash: sha(""),
      amzDate: "20150830T123600Z",
      region: "us-east-1",
      service: "service",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    });
    expect(authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  test("a different secret, body or header gives a different signature", () => {
    const common = {
      method: "PUT",
      host: "h",
      path: "/b/k",
      amzDate: "20260101T000000Z",
      accessKeyId: "id",
    };
    const sign = (secretAccessKey, body, extra = {}) =>
      signRequest({
        ...common,
        secretAccessKey,
        payloadHash: sha(body),
        headers: { host: "h", "x-amz-date": common.amzDate, ...extra },
      });
    const base = sign("a", "x");
    expect(sign("b", "x")).not.toBe(base);
    expect(sign("a", "y")).not.toBe(base);
    expect(sign("a", "x", { "if-none-match": "*" })).not.toBe(base);
  });
});

function recordingFetch(answer) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return answer(String(url), init);
  };
  return { calls, fetchImpl };
}

describe("the bucket client", () => {
  const make = (fetchImpl) =>
    makeBucket({
      accountId: ACCOUNT,
      bucket: "alchemy-state-store-exports",
      accessKeyId: "key-id",
      secretAccessKey: "secret-value",
      fetchImpl,
      clock: () => new Date("2026-12-03T01:02:03.456Z"),
    });

  test("a conditional create sends If-None-Match and signs it, with the key's slashes kept", async () => {
    const { calls, fetchImpl } = recordingFetch(
      () => new Response("", { status: 200, headers: { etag: '"abc"' } }),
    );
    const result = await make(fetchImpl).put("locks/app/prod.json", "{}", {
      ifNoneMatch: "*",
      metadata: { sha256: "ff" },
    });
    expect(result).toEqual({ ok: true, status: 200, etag: '"abc"', preconditionFailed: false });
    const [{ url, init }] = calls;
    expect(url).toBe(
      `https://${ACCOUNT}.r2.cloudflarestorage.com/alchemy-state-store-exports/locks/app/prod.json`,
    );
    expect(init.method).toBe("PUT");
    expect(init.headers["if-none-match"]).toBe("*");
    expect(init.headers["x-amz-meta-sha256"]).toBe("ff");
    expect(init.headers["x-amz-content-sha256"]).toBe(sha("{}"));
    expect(init.headers["x-amz-date"]).toBe("20261203T010203Z");
    expect(init.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=key-id\/20261203\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;if-none-match;x-amz-content-sha256;x-amz-date;x-amz-meta-sha256, Signature=[0-9a-f]{64}$/,
    );
    expect("host" in init.headers).toBe(false);
  });

  test("a 412 is a failed precondition, not an error; If-Match is sent on a rewrite", async () => {
    const { calls, fetchImpl } = recordingFetch(() => new Response("", { status: 412 }));
    const result = await make(fetchImpl).put("k", "{}", { ifMatch: '"e1"' });
    expect(result).toMatchObject({ ok: false, status: 412, preconditionFailed: true });
    expect(calls[0].init.headers["if-match"]).toBe('"e1"');
  });

  test("head reads the length, metadata and times; a 404 is absent; another error is flagged", async () => {
    const present = recordingFetch(
      () =>
        new Response(null, {
          status: 200,
          headers: {
            "content-length": "12",
            etag: '"e"',
            "last-modified": "Thu, 03 Dec 2026 01:00:00 GMT",
            date: "Thu, 03 Dec 2026 01:00:30 GMT",
            "x-amz-meta-sha256": "ab",
          },
        }),
    );
    expect(await make(present.fetchImpl).head("k")).toMatchObject({
      exists: true,
      size: 12,
      etag: '"e"',
      metadata: { sha256: "ab" },
    });
    expect(
      await make(recordingFetch(() => new Response(null, { status: 404 })).fetchImpl).head("k"),
    ).toEqual({ exists: false, status: 404 });
    expect(
      await make(recordingFetch(() => new Response(null, { status: 403 })).fetchImpl).head("k"),
    ).toMatchObject({ exists: false, error: true, status: 403 });
  });

  test("get returns the body; delete treats a missing object as done", async () => {
    expect(
      await make(recordingFetch(() => new Response("hello", { status: 200 })).fetchImpl).get("k"),
    ).toMatchObject({ exists: true, body: "hello" });
    expect(
      await make(recordingFetch(() => new Response(null, { status: 404 })).fetchImpl).delete("k"),
    ).toEqual({ ok: true, status: 404 });
    expect(
      await make(recordingFetch(() => new Response(null, { status: 500 })).fetchImpl).delete("k"),
    ).toEqual({ ok: false, status: 500 });
  });

  test("a network failure throws a message with no header, key or secret in it", async () => {
    const fetchImpl = async () => {
      throw Object.assign(new Error("connect ETIMEDOUT secret-value key-id"), {
        name: "TimeoutError",
      });
    };
    const error = await make(fetchImpl)
      .put("k", "{}")
      .catch((thrown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("the R2 request PUT failed: TimeoutError");
    expect(error.message).not.toMatch(/secret-value|key-id/);
  });
});

describe("deriving the S3 credentials from the API token", () => {
  test("the access key id is the token's id and the secret is the SHA-256 of the token", async () => {
    const { calls, fetchImpl } = recordingFetch(() =>
      Response.json({ success: true, result: { id: "token-id-1", status: "active" } }),
    );
    const credentials = await deriveS3Credentials({ token: TOKEN, accountId: ACCOUNT, fetchImpl });
    expect(credentials).toEqual({ accessKeyId: "token-id-1", secretAccessKey: sha(TOKEN) });
    expect(calls[0].url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/tokens/verify`,
    );
    // The token travels in a header, never in the URL.
    expect(calls[0].url).not.toContain(TOKEN);
  });

  test("a user token is tried at the user endpoint when the account endpoint says no", async () => {
    const { calls, fetchImpl } = recordingFetch((url) =>
      url.includes("/accounts/")
        ? Response.json({ success: false }, { status: 400 })
        : Response.json({ success: true, result: { id: "u1", status: "active" } }),
    );
    expect(
      (await deriveS3Credentials({ token: TOKEN, accountId: ACCOUNT, fetchImpl })).accessKeyId,
    ).toBe("u1");
    expect(calls.map((call) => call.url.split("/v4")[1])).toEqual([
      `/accounts/${ACCOUNT}/tokens/verify`,
      "/user/tokens/verify",
    ]);
  });

  test("an inactive or unverifiable token gives no credentials, and the error names no value", async () => {
    const inactive = recordingFetch(() =>
      Response.json({ success: true, result: { id: "x", status: "expired" } }),
    );
    const error = await deriveS3Credentials({
      token: TOKEN,
      accountId: ACCOUNT,
      fetchImpl: inactive.fetchImpl,
    }).catch((thrown) => thrown);
    expect(error.message).toMatch(/would not verify/);
    expect(error.message).not.toContain(TOKEN);
    const down = async () => {
      throw new Error(`boom ${TOKEN}`);
    };
    const failed = await deriveS3Credentials({
      token: TOKEN,
      accountId: ACCOUNT,
      fetchImpl: down,
    }).catch((thrown) => thrown);
    expect(failed.message).not.toContain(TOKEN);
  });
});
