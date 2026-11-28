import type { BaselineProject, ProjectFile, StaticRule } from "../baseline-check-types.ts";
import { lineOfOffset } from "../jsonc-text.ts";
import { frameRuleSeverity, readDockOrigin } from "./frame-setting.ts";
import { blankComments, finding, isDesignSystemPath } from "./rule-helpers.ts";

/** The three settings, read from `src/frame-settings.ts` when they are plain string literals. */
interface FrameSettingsFile {
  readonly file: ProjectFile;
  /** The settings by name; `undefined` when the object is not three plain string literals. */
  readonly literals: Readonly<Record<"appId" | "atlasUrl" | "dockOrigin", string>> | undefined;
  /** 1-based line of the `FRAME_SETTINGS` object, or of the file's first line. */
  readonly line: number;
}

/**
 * Reads `src/frame-settings.ts`. The object must be exactly `appId`, `atlasUrl` and `dockOrigin`,
 * each a plain double-quoted string: no expression, no template, no spread, no fourth key. An
 * expression such as `"" || "https://elsewhere"` would hand the dock an origin the checker never
 * sees, so anything but a literal is refused.
 */
function readFrameSettingsFile(project: BaselineProject): FrameSettingsFile | undefined {
  const file = project.uiFiles.find((candidate) =>
    /(^|\/)src\/frame-settings\.ts$/.test(candidate.path),
  );
  if (!file) return undefined;
  const text = blankComments(file.text);
  const object = /\bFRAME_SETTINGS\b[^=;]*=\s*\{([^{}]*)\}/.exec(text);
  if (!object) return { file, literals: undefined, line: 1 };
  const line = lineOfOffset(file.text, object.index);
  const body = object[1] ?? "";
  const entries = [...body.matchAll(/\s*([A-Za-z]+)\s*:\s*"([^"\\\n]*)"\s*(?:,|$)/gy)];
  const consumed = entries.reduce((length, entry) => length + entry[0].length, 0);
  const found = new Map(entries.map((entry) => [entry[1] ?? "", entry[2] ?? ""]));
  const plain =
    body.slice(consumed).trim() === "" &&
    entries.length === 3 &&
    found.size === 3 &&
    found.has("appId") &&
    found.has("atlasUrl") &&
    found.has("dockOrigin");
  return {
    file,
    line,
    literals: plain
      ? {
          appId: found.get("appId") ?? "",
          atlasUrl: found.get("atlasUrl") ?? "",
          dockOrigin: found.get("dockOrigin") ?? "",
        }
      : undefined,
  };
}

/** The text of the JSX opening tag that starts at `start` (`<AppFrame ...>`), braces and strings respected. */
function openingTag(text: string, start: number): string {
  let depth = 0;
  let quote: string | undefined;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") quote = character;
    else if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if (character === ">" && depth === 0) return text.slice(start, index + 1);
  }
  return text.slice(start);
}

const FRAME_SETTINGS_FIX =
  "Write src/frame-settings.ts as the kit does: `export const FRAME_SETTINGS: FrameSettings = { appId, atlasUrl, dockOrigin }` with three plain string literals copied from service.yaml (`app`, `frame.atlasUrl`, `frame.assistant.origin`), and pass it to `AppFrame` as `settings={FRAME_SETTINGS}`. In the kit `vp run frame:generate` writes the file; in a monorepo app, write it by hand.";

/**
 * BL-304: the dock is one frame from the one origin in service.yaml `frame.assistant.origin`. The chat
 * is that origin's page; nothing of it is bundled into the app, and the app frames nothing else.
 *
 * Framing another origin, a setting that is not one origin, and settings the checker cannot read
 * are errors at every baseline claim. The migration steps (the settings file) are errors for apps that claim 0.8.0 and warnings below.
 */
const dockIsOneFrame: StaticRule = {
  id: "BL-304",
  title:
    "The assistant panel is one frame from the one origin in service.yaml frame.assistant.origin; the app bundles no assistant and frames no other origin",
  check(project) {
    if (project.kind !== "web") return [];
    const found = [];
    const migration = frameRuleSeverity(project);
    const setting = readDockOrigin(project);
    const appFiles = project.uiFiles.filter((file) => !isDesignSystemPath(file.path));

    if (setting.declared !== "" && setting.origin === undefined) {
      found.push(
        finding(
          "BL-304",
          "error",
          project.serviceYaml.path,
          `service.yaml ${setting.key} "${setting.declared}" is not one origin.`,
          "Set it to the chat's origin alone, such as https://assistant.example.com: https, a host, an optional port and nothing after it. Plain http, a local host, a path and a wildcard are refused. Leave it empty until the chat is deployed.",
        ),
      );
    }

    const settings = readFrameSettingsFile(project);
    if (!settings) {
      found.push(
        finding(
          "BL-304",
          migration,
          project.relativePath(`${project.appDir}/src/frame-settings.ts`),
          "No src/frame-settings.ts gives the frame its settings.",
          FRAME_SETTINGS_FIX,
        ),
      );
    } else if (settings.literals === undefined) {
      found.push(
        finding(
          "BL-304",
          "error",
          settings.file.path,
          "src/frame-settings.ts must give appId, atlasUrl and dockOrigin as three plain string literals.",
          FRAME_SETTINGS_FIX,
          settings.line,
        ),
      );
    } else {
      const app = project.serviceYaml.data?.app;
      if (typeof app === "string" && settings.literals.appId !== app) {
        found.push(
          finding(
            "BL-304",
            migration,
            settings.file.path,
            `src/frame-settings.ts names the app "${settings.literals.appId}" but service.yaml app is "${app}".`,
            FRAME_SETTINGS_FIX,
            settings.line,
          ),
        );
      }
      if (settings.literals.dockOrigin !== setting.declared) {
        found.push(
          finding(
            "BL-304",
            // A dock origin the policy was not written for is another origin: never a warning.
            settings.literals.dockOrigin === "" ? migration : "error",
            settings.file.path,
            `src/frame-settings.ts gives the dock "${settings.literals.dockOrigin}" but service.yaml ${setting.key} is "${setting.declared}".`,
            FRAME_SETTINGS_FIX,
            settings.line,
          ),
        );
      }
      const atlas = project.serviceYaml.data?.frame?.atlasUrl;
      const declaredAtlas = typeof atlas === "string" ? atlas.trim().replace(/\/+$/, "") : "";
      if (settings.literals.atlasUrl !== declaredAtlas) {
        found.push(
          finding(
            "BL-304",
            migration,
            settings.file.path,
            `src/frame-settings.ts gives the asset register "${settings.literals.atlasUrl}" but service.yaml frame.atlasUrl is "${declaredAtlas}".`,
            FRAME_SETTINGS_FIX,
            settings.line,
          ),
        );
      }
    }

    // The frame takes the settings file and nothing else: no object built in place, no spread, no
    // dock origin anywhere else in the app.
    for (const file of appFiles) {
      const text = blankComments(file.text);
      for (const match of text.matchAll(/<AppFrame\b/g)) {
        const tag = openingTag(text, match.index);
        const importsSettings =
          /import\s*\{[^}]*\bFRAME_SETTINGS\b[^}]*\}\s*from\s*["'][^"']*frame-settings(?:\.ts)?["']/.test(
            text,
          );
        if (/\bsettings=\{FRAME_SETTINGS\}/.test(tag) && importsSettings) continue;
        found.push(
          finding(
            "BL-304",
            "error",
            file.path,
            "AppFrame is given settings other than FRAME_SETTINGS from src/frame-settings.ts.",
            FRAME_SETTINGS_FIX,
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      if (settings && file.path === settings.file.path) continue;
      for (const match of text.matchAll(/\bdockOrigin\s*[:=]/g)) {
        found.push(
          finding(
            "BL-304",
            "error",
            file.path,
            "Sets a dockOrigin outside src/frame-settings.ts.",
            "The assistant panel's origin has one source, service.yaml `frame.assistant.origin`, carried by src/frame-settings.ts. Remove this one.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }

    for (const file of appFiles) {
      for (const match of file.text.matchAll(
        /<script[^>]+src=["'](?:https?:)?\/\/|import\(\s*["'](?:https?:)?\/\/|["']https?:\/\/[^"']*\/dock[^"']*\.js["']/gi,
      )) {
        found.push(
          finding(
            "BL-304",
            "error",
            file.path,
            "Loads dock code from another origin.",
            "Remove it. The chat is never loaded as code: it is one frame from the origin in service.yaml `frame.assistant.origin`, drawn by `AppFrame`.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    const dock = setting.origin?.toLowerCase();
    for (const file of appFiles) {
      // A scheme is case-insensitive, and `//host` is another origin too.
      for (const match of blankComments(file.text).matchAll(
        /<iframe\b[^>]*?\bsrc=\{?\s*["'`]((?:https?:)?\/\/[^"'`\s/?#]+)/gi,
      )) {
        const origin = match[1] ?? "";
        if (dock !== undefined && origin.toLowerCase() === dock) continue;
        found.push(
          finding(
            "BL-304",
            "error",
            file.path,
            `Frames "${origin}", which is not the origin in service.yaml ${setting.key}.`,
            "An app frames one other origin, the chat's, and only through `AppFrame`. Remove this frame, or serve the page from the app itself.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

/** The assistant panel rule that can be checked statically, BL-304. */
export const agentRules: readonly StaticRule[] = [dockIsOneFrame];
