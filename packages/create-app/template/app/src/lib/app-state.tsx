import { createContext, use, useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_APP_COLOR_MODE,
  DEFAULT_APP_SETTINGS,
  parseAppColorMode,
  initialAssistantSetting,
  parseAppSettings,
  parseAssistantSetting,
  type AppColorMode,
  type AppSettings,
  type AssistantSetting,
} from "./app-settings.ts";
import { ASSISTANT_ENABLED_IN_CODE } from "../assistant-setting.ts";
import { parseAppProfile, type AppProfile } from "./app-profile.ts";

/** What every page can read: the app's settings, the signed-in person and their colour mode. */
export interface AppState {
  readonly settings: AppSettings;
  readonly setSettings: (settings: AppSettings) => void;
  readonly profile: AppProfile | null;
  /**
   * Whether the assistant panel is drawn, and whether code or an admin decided it. `null` while it
   * loads, so a panel an admin turned off is never drawn and then taken away.
   */
  readonly assistant: AssistantSetting | null;
  readonly setAssistant: (assistant: AssistantSetting) => void;
  /** Set when the Worker refused the person: no group the app admits, or the module policy turned it off. */
  readonly refusal: AppRefusal | null;
  readonly colorMode: AppColorMode;
  readonly setColorMode: (colorMode: AppColorMode) => Promise<void>;
}

/** Why the Worker refused the signed-in person (`/api/app/me`). */
export type AppRefusal = "not-in-allowed-group" | "admission-refused" | "groups-unavailable";

/** Reads a refusal from a `/api/app/me` error response, or `null` for any other failure. */
export function parseAppRefusal(status: number, body: unknown): AppRefusal | null {
  const error =
    body !== null && typeof body === "object" && !Array.isArray(body) && "error" in body
      ? body.error
      : undefined;
  if (status === 403 && (error === "not-in-allowed-group" || error === "identity-mismatch")) {
    return "not-in-allowed-group";
  }
  if (status === 403 && error === "admission-refused") return "admission-refused";
  if (
    status === 503 &&
    (error === "identity-lookup-failed" ||
      error === "app-roles-not-configured" ||
      error === "admission-unavailable")
  ) {
    return "groups-unavailable";
  }
  return null;
}

const AppStateContext = createContext<AppState | null>(null);

function useAppSettings(): readonly [AppSettings, (settings: AppSettings) => void] {
  const [settings, setSettings] = useState(DEFAULT_APP_SETTINGS);

  useEffect(() => {
    let mounted = true;

    async function loadAppSettings() {
      try {
        const response = await fetch("/api/app/settings");
        if (!response.ok) return;
        const result: unknown = await response.json();
        const parsed = parseAppSettings(result);
        if (mounted && parsed.ok) setSettings(parsed.value);
      } catch {
        // The compiled-in secretcity appearance remains usable before D1 settings load.
      }
    }

    void loadAppSettings();
    return () => {
      mounted = false;
    };
  }, []);

  return [settings, setSettings] as const;
}

function useAssistantSetting(): readonly [
  AssistantSetting | null,
  (assistant: AssistantSetting) => void,
] {
  // Code locks it at build time, so a locked setting is known before anything loads.
  const [assistant, setAssistant] = useState<AssistantSetting | null>(
    ASSISTANT_ENABLED_IN_CODE === null ? null : initialAssistantSetting(ASSISTANT_ENABLED_IN_CODE),
  );

  useEffect(() => {
    let mounted = true;
    async function loadAssistantSetting() {
      try {
        const response = await fetch("/api/app/assistant");
        const parsed = response.ok ? parseAssistantSetting(await response.json()) : null;
        if (!mounted) return;
        setAssistant(
          parsed?.ok ? parsed.value : initialAssistantSetting(ASSISTANT_ENABLED_IN_CODE),
        );
      } catch {
        // Without the Worker's answer the panel follows the code, else the default.
        if (mounted) setAssistant(initialAssistantSetting(ASSISTANT_ENABLED_IN_CODE));
      }
    }
    void loadAssistantSetting();
    return () => {
      mounted = false;
    };
  }, []);

  return [assistant, setAssistant] as const;
}

function parseColorModeResponse(value: unknown): AppColorMode | undefined {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("colorMode" in value)
  ) {
    return undefined;
  }
  return parseAppColorMode(value.colorMode);
}

function useAppProfile(): readonly [
  AppProfile | null,
  AppRefusal | null,
  AppColorMode,
  (colorMode: AppColorMode) => Promise<void>,
] {
  const [profile, setProfile] = useState<AppProfile | null>(null);
  const [refusal, setRefusal] = useState<AppRefusal | null>(null);
  const [colorMode, setColorMode] = useState(DEFAULT_APP_COLOR_MODE);

  useEffect(() => {
    let mounted = true;

    async function loadCurrentAppProfile() {
      try {
        const response = await fetch("/api/app/me");
        if (!response.ok) {
          const body: unknown = await response.json().catch(() => null);
          if (mounted) setRefusal(parseAppRefusal(response.status, body));
          return;
        }
        const payload: unknown = await response.json();
        const parsed = parseAppProfile(payload);
        if (mounted && parsed.ok) {
          setProfile(parsed.value);
          setColorMode(parsed.value.colorMode);
        }
      } catch {
        // The local/system display preference remains usable while profile data is unavailable.
      }
    }

    void loadCurrentAppProfile();
    return () => {
      mounted = false;
    };
  }, []);

  async function saveCurrentColorMode(nextColorMode: AppColorMode) {
    const previousColorMode = colorMode;
    setColorMode(nextColorMode);
    try {
      const response = await fetch("/api/app/preferences", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ colorMode: nextColorMode }),
      });
      if (!response.ok) {
        setColorMode(previousColorMode);
        return;
      }
      const payload: unknown = await response.json();
      const savedColorMode = parseColorModeResponse(payload);
      if (!savedColorMode) {
        setColorMode(previousColorMode);
        return;
      }
      setColorMode(savedColorMode);
      setProfile((current) => (current ? { ...current, colorMode: savedColorMode } : current));
    } catch {
      setColorMode(previousColorMode);
    }
  }

  return [profile, refusal, colorMode, saveCurrentColorMode] as const;
}

/** Loads settings and the signed-in person once, for every page under it. */
export function AppStateProvider({ children }: { readonly children: ReactNode }) {
  const [settings, setSettings] = useAppSettings();
  const [profile, refusal, colorMode, setColorMode] = useAppProfile();
  const [assistant, setAssistant] = useAssistantSetting();
  return (
    <AppStateContext
      value={{
        settings,
        setSettings,
        assistant,
        setAssistant,
        profile,
        refusal,
        colorMode,
        setColorMode,
      }}
    >
      {children}
    </AppStateContext>
  );
}

/** The app state; throws outside {@link AppStateProvider}. */
export function useAppState(): AppState {
  const state = use(AppStateContext);
  if (!state) throw new Error("useAppState needs an AppStateProvider above it.");
  return state;
}
