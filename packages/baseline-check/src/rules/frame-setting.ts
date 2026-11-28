import type { BaselineProject, FindingSeverity } from "../baseline-check-types.ts";
import { claimsBaselineAtLeast } from "./rule-helpers.ts";

/**
 * The assistant panel's one origin as `service.yaml` declares it: `frame.assistant.origin`, or the
 * older `frame.dockOrigin` when there is no `frame.assistant` block. `declared` is the value as
 * written (empty when the block or the field is absent); `origin` is that value when it is one
 * origin, else `undefined`; `key` is the field it was read from, for messages.
 */
export interface DockOriginSetting {
  readonly declared: string;
  readonly origin: string | undefined;
  readonly key: "frame.assistant.origin" | "frame.dockOrigin";
}

/**
 * True for exactly one origin: `https://host` or `https://host:port`, nothing after it. No path,
 * no trailing slash, no wildcard, no credentials, no plain http and no local host: this is the
 * origin a deployed app frames. The same test as `parseFrameOrigin` in `@secretcity/ui`, which the
 * dock applies.
 */
export function isOneOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value || url.protocol !== "https:") return false;
  if (url.hostname === "localhost" || /^[\d.]+$/.test(url.hostname)) return false;
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(url.hostname);
}

/** Reads the assistant panel's origin from the app's `service.yaml`. */
export function readDockOrigin(project: BaselineProject): DockOriginSetting {
  const frame = project.serviceYaml.data?.frame;
  const assistant = frame?.assistant;
  const fromAssistant = assistant !== undefined && assistant !== null;
  const key = fromAssistant ? "frame.assistant.origin" : "frame.dockOrigin";
  // A block that is not a record (a string, a list) is kept as written, so it is reported.
  const value = !fromAssistant
    ? frame?.dockOrigin
    : typeof assistant === "object" && !Array.isArray(assistant)
      ? "origin" in assistant
        ? assistant.origin
        : undefined
      : assistant;
  // A value that is not text (a number, a list) is kept as written, so it is reported as not an origin.
  const declared =
    typeof value === "string" ? value.trim() : value == null ? "" : JSON.stringify(value);
  return {
    declared,
    key,
    origin: declared !== "" && isOneOrigin(declared) ? declared : undefined,
  };
}

/**
 * The frame's migration steps (the settings file, the removed dock import, naming the dock origin
 * in the policy) ship in baseline 0.8.0 as a hard cut-over: an error for apps that claim it, a
 * warning below, so an app moves when it takes the release. Framing another origin is never
 * gated: it is an error at every claim.
 */
export function frameRuleSeverity(project: BaselineProject): FindingSeverity {
  return claimsBaselineAtLeast(project, 8) ? "error" : "warn";
}
