import { createContext, use, useState, type ReactNode } from "react";
import { APP_COLOR_MODES, type AppColorMode, type AppThemePreset } from "./app-settings.ts";

/** What every page of the reference site can read. There is no sign-in: the person is a sample. */
export interface AppState {
  readonly themePreset: AppThemePreset;
  readonly colorMode: AppColorMode;
  readonly setColorMode: (colorMode: AppColorMode) => void;
}

const COLOR_MODE_KEY = "reference:colour-mode";

/** The mode the visitor chose last time, or `system`. Storage can be blocked, so every read is guarded. */
function savedColorMode(): AppColorMode {
  try {
    const saved = window.localStorage.getItem(COLOR_MODE_KEY);
    return APP_COLOR_MODES.find((mode) => mode === saved) ?? "system";
  } catch {
    return "system";
  }
}

const AppStateContext = createContext<AppState | null>(null);

/** Holds the visitor's colour mode for every page under it. */
export function AppStateProvider({ children }: { readonly children: ReactNode }) {
  const [colorMode, setColorModeState] = useState<AppColorMode>(savedColorMode);

  function setColorMode(next: AppColorMode) {
    setColorModeState(next);
    try {
      window.localStorage.setItem(COLOR_MODE_KEY, next);
    } catch {
      // The choice then lasts only until the page reloads.
    }
  }

  return (
    <AppStateContext value={{ themePreset: "secretcity", colorMode, setColorMode }}>
      {children}
    </AppStateContext>
  );
}

/** The reference site's state; throws when used outside the provider. */
export function useAppState(): AppState {
  const state = use(AppStateContext);
  if (!state) throw new Error("useAppState needs an AppStateProvider above it.");
  return state;
}
