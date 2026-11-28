import { Button } from "@cloudflare/kumo/components/button";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Avatar, COLOR_MODES, ProfileFieldRow, ProfileSection } from "@secretcity/ui";
import type { AppColorMode } from "../lib/app-settings.ts";
import type { AppProfile } from "../lib/app-profile.ts";

const COLOR_MODE_LABELS: Record<AppColorMode, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

/**
 * The app's profile page: who the person is in this app, read-only, and the preferences the app
 * keeps for them, such as the colour mode.
 */
export function AppProfilePage({
  colorMode,
  onColorModeChange,
  profile,
}: {
  readonly colorMode: AppColorMode;
  readonly onColorModeChange: (colorMode: AppColorMode) => Promise<void>;
  readonly profile: AppProfile | null;
}) {
  if (!profile) return <p className="small text-ink-muted">Loading profile…</p>;

  return (
    <div className="flex max-w-measure flex-col gap-8">
      <ProfileSection title="You in this app">
        <div className="mb-2 flex items-center gap-4">
          <Avatar person={profile} size={48} />
          <p className="h3 m-0 text-ink">{profile.displayName}</p>
        </div>
        <dl className="m-0">
          <ProfileFieldRow label="Email">{profile.email}</ProfileFieldRow>
          <ProfileFieldRow label="Role in this app">{profile.role}</ProfileFieldRow>
        </dl>
      </ProfileSection>

      <ProfileSection title="Preferences in this app" description="Only this app uses these.">
        <LayerCard className="p-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Colour mode">
            {COLOR_MODES.map((mode) => (
              <Button
                aria-pressed={mode === colorMode}
                key={mode}
                onClick={() => void onColorModeChange(mode)}
                variant={mode === colorMode ? "secondary" : "ghost"}
              >
                {COLOR_MODE_LABELS[mode]}
              </Button>
            ))}
          </div>
        </LayerCard>
      </ProfileSection>
    </div>
  );
}
