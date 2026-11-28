// Writes the frame's settings from service.yaml `app` and `frame`, so the dock, the standard forms
// and the Content Security Policy all read one setting (docs/design-system.md, The frame;
// docs/baseline.md BL-304 and BL-505).
//   vp run frame:generate   write apps/web/src/frame-settings.ts and src/assistant-setting.ts, and
//                           set frame-src in public/_headers
//   vp run frame:check      fail if either is stale (part of `vp run ready`)
//
// `frame.assistant.origin` is the one origin the assistant panel frames: the policy gains
// `frame-src` for exactly that origin, and is unchanged while the setting is empty.
// `frame.assistant.enabled`, when set, locks the panel on or off in code; the admin switch then
// shows as locked. The older `frame.dockOrigin` is still read when `frame.assistant` is absent.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const root = new URL("../../", import.meta.url);
const SETTINGS_PATH = "apps/web/src/frame-settings.ts";
const HEADERS_PATH = "apps/web/public/_headers";
const ASSISTANT_SETTING_PATH = "apps/web/src/assistant-setting.ts";

/**
 * True for exactly one origin: `https://host` or `https://host:port`, nothing after it. Plain http
 * and a local host are refused: this is the origin a deployed app frames. The dock
 * (`parseFrameOrigin` in @secretcity/ui) and baseline-check apply the same test.
 */
export function isOneOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value || url.protocol !== "https:") return false;
  if (url.hostname === "localhost" || /^[\d.]+$/.test(url.hostname)) return false;
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(url.hostname);
}

/**
 * Reads and validates the app id and the `frame` block of service.yaml. An absent block is empty.
 * `assistantEnabled` is `true` or `false` when `frame.assistant.enabled` locks the panel, else
 * `null` (the admin switch decides).
 */
export function readFrameSettings(source) {
  const manifest = parseDocument(source, { uniqueKeys: true }).toJS();
  if (typeof manifest?.app !== "string" || manifest.app.trim() === "") {
    throw new Error("service.yaml app must be the app's id.");
  }
  const frame = manifest.frame ?? {};
  const text = (record, name, label) => {
    const value = record[name] ?? "";
    if (typeof value !== "string") throw new Error(`service.yaml ${label} must be text.`);
    return value.trim();
  };
  const assistant = frame.assistant ?? null;
  if (assistant !== null && (typeof assistant !== "object" || Array.isArray(assistant))) {
    throw new Error("service.yaml frame.assistant must be a block with origin and enabled.");
  }
  if (assistant !== null && Object.hasOwn(frame, "dockOrigin")) {
    throw new Error(
      "service.yaml frame has both assistant and dockOrigin. Keep frame.assistant.origin and remove frame.dockOrigin.",
    );
  }
  const originKey = assistant === null ? "frame.dockOrigin" : "frame.assistant.origin";
  const dockOrigin =
    assistant === null
      ? text(frame, "dockOrigin", originKey)
      : text(assistant, "origin", originKey);
  const enabled = assistant?.enabled ?? null;
  if (enabled !== null && typeof enabled !== "boolean") {
    throw new Error("service.yaml frame.assistant.enabled must be true, false or left out.");
  }
  const atlasUrl = text(frame, "atlasUrl", "frame.atlasUrl").replace(/\/+$/, "");
  if (dockOrigin !== "" && !isOneOrigin(dockOrigin)) {
    throw new Error(
      `service.yaml ${originKey} "${dockOrigin}" is not one origin: https, a host, an optional port and nothing after it. Plain http and a local host are refused.`,
    );
  }
  if (atlasUrl !== "" && !/^https:\/\/[^\s/]+/.test(atlasUrl)) {
    throw new Error(`service.yaml frame.atlasUrl "${atlasUrl}" is not an https address.`);
  }
  return { appId: manifest.app.trim(), atlasUrl, dockOrigin, assistantEnabled: enabled };
}

/** Renders `src/frame-settings.ts`. */
export function renderFrameSettingsModule(settings) {
  return `// Generated from service.yaml \`app\` and \`frame\` by tooling/kit/sync-frame-settings.mjs. Do not edit.
// Change service.yaml and run \`vp run frame:generate\`; it also sets \`frame-src\` in public/_headers.
import type { FrameSettings } from "@secretcity/ui";

/** The settings this app gives the frame: its id, the asset register's address and the assistant panel's one origin. */
export const FRAME_SETTINGS: FrameSettings = {
  appId: ${JSON.stringify(settings.appId)},
  atlasUrl: ${JSON.stringify(settings.atlasUrl)},
  dockOrigin: ${JSON.stringify(settings.dockOrigin)},
};
`;
}

/**
 * Renders \`src/assistant-setting.ts\`: the assistant panel's lock in code. It is its own file, with
 * no imports, so the Worker can read it as well as the page.
 */
export function renderAssistantSettingModule(settings) {
  return `// Generated from service.yaml \`frame.assistant.enabled\` by tooling/kit/sync-frame-settings.mjs. Do not edit.
// Change service.yaml and run \`vp run frame:generate\`. In a monorepo app, edit this file by hand.

/**
 * true or false locks the assistant panel on or off for every environment, and the admin switch
 * shows as locked; null leaves it to the admin switch (on until an admin turns it off).
 */
export const ASSISTANT_ENABLED_IN_CODE: boolean | null = ${JSON.stringify(settings.assistantEnabled ?? null)};
`;
}

/**
 * Sets the Content Security Policy's frame source in a `_headers` file. With a dock origin the
 * policy has `frame-src <origin>` (and `'self'` first when the app already framed its own pages);
 * with none, no directive that governs frames is left naming another origin. Every other directive
 * is left as it is.
 *
 * Directive names are read as a browser reads them, case-insensitively: every `frame-src` and
 * every `child-src` (which frames fall back to) is dropped before the one `frame-src` is written,
 * so a `FRAME-SRC *` cannot survive beside it or in its place.
 */
export function applyFrameSource(headers, dockOrigin) {
  const policyLine = /^(\s*Content-Security-Policy:\s*)(.+)$/im;
  const match = policyLine.exec(headers);
  if (!match) throw new Error("_headers has no Content-Security-Policy line.");
  const directives = match[2]
    .split(";")
    .map((directive) => directive.trim())
    .filter((directive) => directive !== "");
  const nameOf = (directive) => directive.split(/\s+/)[0].toLowerCase();
  const frames = directives.filter((directive) => nameOf(directive) === "frame-src");
  // The first frame-src is the one a browser enforces: only it says whether the app framed itself.
  const framesSelf =
    frames[0]
      ?.split(/\s+/)
      .slice(1)
      .some((source) => source.toLowerCase() === "'self'") ?? false;
  const kept = directives.filter(
    (directive) => nameOf(directive) !== "frame-src" && nameOf(directive) !== "child-src",
  );
  const sources = [framesSelf ? "'self'" : "", dockOrigin].filter((source) => source !== "");
  if (sources.length > 0) {
    // After connect-src, where the other fetch directives sit; else before object-src or at the end.
    const after = kept.findIndex((directive) => nameOf(directive) === "connect-src");
    const before = kept.findIndex((directive) => nameOf(directive) === "object-src");
    const at = after !== -1 ? after + 1 : before !== -1 ? before : kept.length;
    kept.splice(at, 0, `frame-src ${sources.join(" ")}`);
  }
  return headers.replace(policyLine, `${match[1]}${kept.join("; ")}`);
}

function run() {
  const read = (path) => readFileSync(new URL(path, root), "utf8");
  const settings = readFrameSettings(read("service.yaml"));
  const outputs = [
    [SETTINGS_PATH, renderFrameSettingsModule(settings)],
    [ASSISTANT_SETTING_PATH, renderAssistantSettingModule(settings)],
    [HEADERS_PATH, applyFrameSource(read(HEADERS_PATH), settings.dockOrigin)],
  ];
  if (process.argv.includes("--check")) {
    const stale = outputs
      .filter(([path, contents]) => read(path) !== contents)
      .map(([path]) => path);
    if (stale.length > 0) {
      console.error(
        `Stale frame settings: ${stale.join(", ")}. Run \`vp run frame:generate\` and commit the result.`,
      );
      process.exit(1);
    }
    console.log("The frame settings and the frame source match service.yaml.");
    return;
  }
  for (const [path, contents] of outputs) writeFileSync(new URL(path, root), contents);
  console.log(
    settings.dockOrigin === ""
      ? `Wrote ${SETTINGS_PATH} and ${ASSISTANT_SETTING_PATH}. No assistant origin: the policy frames nothing from another origin.`
      : `Wrote ${SETTINGS_PATH} and set frame-src ${settings.dockOrigin} in ${HEADERS_PATH}.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
