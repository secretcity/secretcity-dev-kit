// What an app made from the kit owns, as tooling needs it: the default `kit-app.json`, the files the
// checker compares by structure, and how `.copier-answers.yml` names the kit. The shared rules (path
// grammar, reserved files, the manifest's shape) are in `@secretcity/baseline-check/upgradability`.
// Design: docs/design/stay-upgradable.md.
import {
  DEFAULT_PATHS,
  DEFAULT_VALUES,
  parseKitApp,
} from "@secretcity/baseline-check/upgradability";

/**
 * Files an app may change only by `kit:init`'s identity rewrite: the kit's text, with the kit's
 * stack id replaced by the app's, must equal the app's text. The list is empty now that the Alchemy
 * stack owns the Worker and `apps/web/cloudflare.config.ts` is gone: the stack reads the id from
 * service.yaml, so there is nothing to rewrite.
 */
export const IDENTITY_FILES = [];

/** Outputs a generator writes in an app that an overlay's list does not hold. Each is held by a `ready` step. */
export const APP_GENERATED_EXTRA = ["apps/web/src/routeTree.gen.ts", "pnpm-lock.yaml"];

const TAG_SHAPE = /^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** The default manifest for a new app. `tag` and `repository` are checked by `parseKitApp` on read. */
export function defaultKitApp({ repository, tag }) {
  return {
    schemaVersion: 1,
    upstream: "tracked",
    kit: { repository, tag },
    paths: [...DEFAULT_PATHS],
    values: Object.fromEntries(
      Object.entries(DEFAULT_VALUES).map(([file, keys]) => [file, [...keys]]),
    ),
  };
}

/**
 * `kit-app.json` as tooling writes it: two-space indentation, a final newline, and a list of strings on
 * one line when it fits in 100 columns, the way the formatter lays JSON out (so `vp check` accepts it).
 */
export function kitAppText(app) {
  const lay = (value, indent, prefixLength) => {
    if (Array.isArray(value)) {
      const inline = `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
      if (indent.length + prefixLength + inline.length + 1 <= 100) return inline;
      const inner = `${indent}  `;
      return `[\n${value.map((item) => `${inner}${JSON.stringify(item)}`).join(",\n")}\n${indent}]`;
    }
    if (value !== null && typeof value === "object") {
      const entries = Object.entries(value);
      if (entries.length === 0) return "{}";
      const inner = `${indent}  `;
      const lines = entries.map(([key, item]) => {
        const head = `${JSON.stringify(key)}: `;
        return `${inner}${head}${lay(item, inner, head.length)}`;
      });
      // A small object of short scalars stays on one line, as the formatter keeps one written so.
      return `{\n${lines.join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(value);
  };
  return `${lay(app, "", 0)}\n`;
}

/**
 * The kit's address as an https Git URL, from what Copier recorded in `_src_path`: `gh:o/r`,
 * `gl:o/r`, `git@host:path`, `ssh://git@host/path` and https URLs. A local folder, a URL with a
 * credential, or anything else returns `undefined`, so a local path or a token is never recorded.
 */
export function normaliseSource(source) {
  if (typeof source !== "string") return undefined;
  const text = source.trim();
  let url;
  let match;
  if ((match = /^gh:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?$/.exec(text))) {
    url = `https://github.com/${match[1]}.git`;
  } else if ((match = /^gl:([A-Za-z0-9._/-]+?)(?:\.git)?$/.exec(text))) {
    url = `https://gitlab.com/${match[1]}.git`;
  } else if ((match = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9._/-]+?)(?:\.git)?$/.exec(text))) {
    url = `https://${match[1]}/${match[2]}.git`;
  } else if (
    (match = /^ssh:\/\/git@([A-Za-z0-9.-]+)(?::\d+)?\/([A-Za-z0-9._/-]+?)(?:\.git)?$/.exec(text))
  ) {
    url = `https://${match[1]}/${match[2]}.git`;
  } else if (
    (match = /^(https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/[A-Za-z0-9._~/-]+?)(?:\.git)?$/.exec(text))
  ) {
    url = `${match[1]}.git`;
  } else {
    return undefined;
  }
  const check = parseKitApp(
    JSON.stringify({ ...defaultKitApp({ repository: url, tag: "v0.0.0" }) }),
  );
  return check.ok ? url : undefined;
}

/** The kit release tag `.copier-answers.yml` `_commit` names, when it has the shape of one. */
export function tagFromCommit(commit) {
  return typeof commit === "string" && TAG_SHAPE.test(commit) ? commit : undefined;
}

/**
 * What `kit:init` records as the kit: `repository` from the answers' `_src_path` when it is a
 * safe https address, else the snapshot's; `tag` from `_commit` when it names a release, else `v`
 * plus the snapshot's version. `note` says when the answers could not be used.
 */
export function kitSource({ answers, snapshot }) {
  const fromAnswers = normaliseSource(answers?._src_path);
  const note =
    answers?._src_path !== undefined && fromAnswers === undefined
      ? "the kit's address in .copier-answers.yml is not a public https address, so kit-app.json names the address the snapshot records"
      : undefined;
  return {
    repository: fromAnswers ?? snapshot.kit.repository,
    tag: tagFromCommit(answers?._commit) ?? `v${snapshot.kit.version}`,
    note,
  };
}
