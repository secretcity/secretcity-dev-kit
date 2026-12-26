import { InfoBadge } from "@secretcity/ui";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { APP_COLOR_MODES, APP_THEME_PRESETS } from "../lib/app-settings.ts";
import { APP_THEME_LABEL } from "../brand.ts";

const semanticColorTokens = [
  { label: "Canvas", token: "--color-kumo-canvas" },
  { label: "Base", token: "--color-kumo-base" },
  { label: "Elevated", token: "--color-kumo-elevated" },
  { label: "Recessed", token: "--color-kumo-recessed" },
  { label: "Tint", token: "--color-kumo-tint" },
  { label: "Brand", token: "--color-kumo-brand" },
  { label: "Info", token: "--color-kumo-info" },
  { label: "Success", token: "--color-kumo-success" },
  { label: "Warning", token: "--color-kumo-warning" },
  { label: "Danger", token: "--color-kumo-danger" },
] as const;

/** Compares supported Kumo theme presets, display modes, and semantic color tokens. */
export function KumoThemesPage() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">
          Themes and semantic tokens
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-ink-muted">
          The {APP_THEME_LABEL} theme is the default brand; Kumo remains available as a secondary
          visual option. Pair either theme with system, light, or dark mode and use semantic tokens.
        </p>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="font-semibold text-ink">Preset and display-mode previews</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {APP_THEME_PRESETS.flatMap((preset) =>
            (["light", "dark"] as const).map((mode) => (
              <LayerCard
                key={`${preset}-${mode}`}
                className="flex flex-col gap-4 p-4"
                data-theme={preset}
                data-mode={mode}
                style={{ colorScheme: mode, backgroundColor: "var(--surface)" }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="font-medium text-ink">
                      {preset === "secretcity" ? `${APP_THEME_LABEL} theme` : "Kumo"}
                    </h4>
                    <p className="mt-1 text-xs text-ink-muted">{mode} color mode</p>
                  </div>
                  <InfoBadge current={preset === "secretcity"}>{preset}</InfoBadge>
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {semanticColorTokens.map((token) => (
                    <div key={token.token} className="flex min-w-0 flex-col gap-1">
                      <div
                        aria-label={`${token.label} ${mode} color sample`}
                        className="h-7 rounded-sm border border-line"
                        role="img"
                        style={{ background: `var(${token.token})` }}
                      />
                      <span className="truncate text-[10px] text-ink-muted">{token.label}</span>
                    </div>
                  ))}
                </div>
              </LayerCard>
            )),
          )}
        </div>
        <p className="text-xs text-ink-muted">
          Color mode options: {APP_COLOR_MODES.join(", ")}. System mode follows the device
          preference.
        </p>
      </section>

      <LayerCard className="flex flex-col gap-3 p-5">
        <h3 className="font-semibold text-ink">Application configuration</h3>
        <p className="text-sm leading-6 text-ink-muted">
          The app applies `data-theme`, `data-mode`, and the matching CSS `color-scheme` to the
          document root. Kumo tokens, native controls, and `light-dark()` colors then follow the
          saved preset and per-user color mode.
        </p>
        <pre className="overflow-x-auto rounded-none bg-surface-raised p-4 text-xs text-ink">
          <code>{`<html data-theme="secretcity" data-mode="dark">
  <!-- Kumo components use the theme's semantic color tokens. -->
</html>`}</code>
        </pre>
      </LayerCard>

      <section className="flex flex-col gap-4">
        <div>
          <h3 className="font-semibold text-ink">Semantic color tokens</h3>
          <p className="text-sm text-ink-muted">
            These utility classes follow the active theme and color mode.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {semanticColorTokens.map((token) => (
            <LayerCard key={token.token} className="flex flex-col gap-3 p-3">
              <div
                aria-label={`${token.label} current theme sample`}
                className="h-12 rounded-md border border-line"
                role="img"
                style={{ background: `var(${token.token})` }}
              />
              <div>
                <p className="text-sm font-medium text-ink">{token.label}</p>
                <code className="text-xs text-ink-muted">{token.token}</code>
              </div>
            </LayerCard>
          ))}
        </div>
      </section>
    </div>
  );
}
