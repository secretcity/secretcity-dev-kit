import { expect, test } from "vite-plus/test";
import { readAccessCredentials } from "./access-credentials.ts";

test("both variables become Access headers and are listed as secrets", () => {
  const credentials = readAccessCredentials({
    PREVIEW_VERIFIER_CLIENT_ID: "id.access",
    PREVIEW_VERIFIER_CLIENT_SECRET: "s3cret",
  });
  expect(credentials.headers).toEqual({
    "CF-Access-Client-Id": "id.access",
    "CF-Access-Client-Secret": "s3cret",
  });
  expect(credentials.secrets).toEqual(["id.access", "s3cret"]);
});

test("neither variable means no headers, for a local server without Access", () => {
  expect(readAccessCredentials({})).toEqual({ headers: {}, secrets: [] });
});

test("one variable alone is an error that does not echo the value", () => {
  expect(() => readAccessCredentials({ PREVIEW_VERIFIER_CLIENT_ID: "id.access" })).toThrow(
    /both PREVIEW_VERIFIER_CLIENT_ID and PREVIEW_VERIFIER_CLIENT_SECRET/,
  );
});
