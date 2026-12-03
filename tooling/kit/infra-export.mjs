// The state export taken before an apply (docs/design/guarded-apply.md, "The state export").
// One JSON document goes from memory to the retained bucket with `If-None-Match: *` (an export
// never overwrites another), then a HEAD must show the same length and sha256. The document holds
// decrypted state: it never goes to disk, a log or the terminal.
import { createHash } from "node:crypto";

// Taken at load so code imported later cannot change what an export's digest means.
const sha256Of = createHash;
import { Stop } from "./infra-guard.mjs";

const stamp = (date) =>
  date
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replaceAll(":", "-");

/** `state/<stack>/<stage>/<UTC time>_<code without hyphens>_<commit 12>.json` */
export function exportKeyFor({ stack, stage, code, commit, takenAt }) {
  const codeText = typeof code === "string" && code !== "" ? code.replaceAll("-", "") : "manual";
  return `state/${stack}/${stage}/${stamp(takenAt)}_${codeText}_${commit.slice(0, 12)}.json`;
}

/** The export document: rows are already encoded for restore, and are sorted by fqn here. */
export function exportDocument({ stack, stage, commit, code, takenAt, rows, output }) {
  const sorted = [...rows].sort((a, b) => (a.fqn < b.fqn ? -1 : a.fqn > b.fqn ? 1 : 0));
  return {
    v: 1,
    stack,
    stage,
    commit,
    code: code ?? null,
    takenAt: takenAt.toISOString(),
    resources: sorted,
    output: output ?? null,
  };
}

/**
 * Writes the export and verifies it. Resolves `{ key, sha256, bytes }` or throws a Stop that says
 * nothing was applied. Never puts the document, a row or a header value in a message.
 */
export async function writeStateExport({ bucket, bucketName, document, key }) {
  const body = JSON.stringify(document);
  const sha256 = sha256Of("sha256").update(body, "utf8").digest("hex");
  const bytes = Buffer.byteLength(body, "utf8");
  const failed = (why) => new Stop(`the state export failed (${why}); nothing was applied`);
  let put;
  try {
    put = await bucket.put(key, body, {
      ifNoneMatch: "*",
      metadata: { sha256, commit: document.commit, code: document.code ?? "manual" },
    });
  } catch (error) {
    throw failed(error instanceof Error ? error.message : "the request failed");
  }
  if (!put.ok)
    throw failed(
      put.preconditionFailed ? "an export with that key exists already" : `HTTP ${put.status}`,
    );
  let head;
  try {
    head = await bucket.head(key);
  } catch (error) {
    throw failed(error instanceof Error ? error.message : "the check failed");
  }
  if (!head.exists) throw failed("the object cannot be found after the write");
  if (head.size !== bytes || head.metadata?.sha256 !== sha256) {
    throw failed("the stored object is not the one written");
  }
  return { key: `r2://${bucketName}/${key}`, objectKey: key, sha256, bytes };
}
