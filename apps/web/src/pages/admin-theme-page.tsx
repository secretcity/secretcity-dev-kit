import { useEffect, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Select } from "@cloudflare/kumo/components/select";
import { Tabs } from "@cloudflare/kumo/components/tabs";
import {
  APP_THEME_PRESETS,
  DEFAULT_APP_SETTINGS,
  parseAppSettings,
  type AppSettings,
} from "../lib/app-settings.ts";
import { ApplicationBrand, InfoBadge, KindBadge } from "@secretcity/ui";
import { APP_FAMILY, APP_NAME } from "../brand.ts";
import { APP_THEME_LABEL } from "../brand.ts";

/** The tabs of the theme page; the route keeps the current one in its `tab` search parameter. */
export const ADMIN_THEME_TABS = ["branding", "preset"] as const;
export type AdminThemeTab = (typeof ADMIN_THEME_TABS)[number];

const themeSettingsTabs = [
  { value: "branding", label: "Branding" },
  { value: "preset", label: "Theme" },
];

/** Edits the app title, same-origin logo path, and secretcity or Kumo theme on /admin/theme. */
export function AdminThemePage({
  settings,
  onSettingsSaved,
  tab,
  onTabChange,
}: {
  readonly settings: AppSettings;
  readonly onSettingsSaved: (settings: AppSettings) => void;
  readonly tab: AdminThemeTab;
  readonly onTabChange: (tab: AdminThemeTab) => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => setDraft(settings), [settings]);

  async function saveTheme(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");

    try {
      const response = await fetch("/api/admin/theme", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!response.ok) {
        setMessage("Theme settings could not be saved. Confirm Access and D1 are configured.");
        return;
      }

      const payload: unknown = await response.json();
      const parsed = parseAppSettings(payload);
      if (!parsed.ok) {
        setMessage("Theme settings were saved, but the response was invalid.");
        return;
      }

      onSettingsSaved(parsed.value);
      setMessage("Theme settings saved.");
    } catch {
      setMessage("Theme settings could not be saved. Confirm Access and D1 are configured.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">
          Application branding and theme
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-ink-muted">
          Set the app title and logo, then choose the {APP_THEME_LABEL} theme or the secondary Kumo
          theme. Personal color mode is available from the profile menu.
        </p>
      </section>

      <Tabs
        variant="segmented"
        tabs={themeSettingsTabs}
        value={tab}
        onValueChange={(value) => {
          if (value === "branding" || value === "preset") onTabChange(value);
        }}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.85fr)]">
        <LayerCard className="p-6">
          <form className="flex flex-col gap-5" onSubmit={saveTheme}>
            {tab === "branding" ? (
              <>
                <Input
                  label="Application title"
                  maxLength={80}
                  value={draft.applicationTitle}
                  onChange={(event) => {
                    const applicationTitle = event.currentTarget.value;
                    setDraft((current) => ({ ...current, applicationTitle }));
                  }}
                />
                <Input
                  label="Application logo path"
                  maxLength={240}
                  placeholder="/brand/logo.svg"
                  description="Use a same-origin path such as /brand/logo.svg and add the image to the app's public assets."
                  value={draft.applicationLogoUrl}
                  onChange={(event) => {
                    const applicationLogoUrl = event.currentTarget.value;
                    setDraft((current) => ({ ...current, applicationLogoUrl }));
                  }}
                />
              </>
            ) : (
              <Select
                label="Application theme"
                value={draft.themePreset}
                items={{ secretcity: `${APP_THEME_LABEL} theme`, kumo: "Kumo" }}
                onValueChange={(value) => {
                  if (typeof value !== "string") return;
                  const themePreset = APP_THEME_PRESETS.find((preset) => preset === value);
                  if (themePreset) setDraft((current) => ({ ...current, themePreset }));
                }}
              />
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? "Saving…" : "Save theme"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDraft(DEFAULT_APP_SETTINGS)}
              >
                Reset defaults
              </Button>
              {message && (
                <InfoBadge current={message === "Theme settings saved."}>{message}</InfoBadge>
              )}
            </div>
          </form>
        </LayerCard>

        <LayerCard className="flex flex-col gap-4 p-6">
          <KindBadge>Live preview</KindBadge>
          <div
            className="flex min-h-28 flex-col items-start justify-center gap-3 rounded-none border border-line bg-bg p-5"
            data-theme={draft.themePreset}
          >
            <ApplicationBrand
              applicationTitle={draft.applicationTitle || APP_NAME}
              logoUrl={draft.applicationLogoUrl}
              family={APP_FAMILY}
              wrapperClassName="max-w-full"
            />
            <p className="text-sm text-ink-muted">
              {draft.themePreset === "secretcity" ? `${APP_THEME_LABEL} theme` : "Kumo theme"}
            </p>
          </div>
          <p className="text-xs text-ink-muted">
            Logo values are restricted to same-origin asset paths; remote image hosts are not
            loaded.
          </p>
        </LayerCard>
      </div>
    </div>
  );
}
