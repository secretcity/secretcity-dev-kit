import { useState } from "react";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Switch } from "@cloudflare/kumo/components/switch";
import { AbsentBadge, CodeBlock, InfoBadge } from "@secretcity/ui";
import { parseAssistantSetting, type AssistantSetting } from "../lib/app-settings.ts";

/** What the last save did, for the line beside the switch. */
type SaveState = "idle" | "saving" | "saved" | "failed";

/** Props for {@link AdminAssistantPage}. */
export interface AdminAssistantPageProps {
  /** The setting in force; `null` while it loads. */
  readonly assistant: AssistantSetting | null;
  /** The assistant's address from `service.yaml` `frame.assistant.origin`; empty when not set. */
  readonly origin: string;
  readonly onAssistantSaved: (assistant: AssistantSetting) => void;
}

/**
 * The assistant panel's admin switch on /admin/assistant: one switch, on or off for the whole app,
 * saved as soon as it is flipped. When `service.yaml` sets `frame.assistant.enabled` the code wins
 * and the switch is drawn locked, with the setting to change instead.
 */
export function AdminAssistantPage({
  assistant,
  onAssistantSaved,
  origin,
}: AdminAssistantPageProps) {
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const locked = assistant?.source === "code";

  async function switchAssistant(enabled: boolean) {
    setSaveState("saving");
    try {
      const response = await fetch("/api/admin/assistant", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const parsed = response.ok ? parseAssistantSetting(await response.json()) : null;
      if (!parsed?.ok) {
        setSaveState("failed");
        return;
      }
      onAssistantSaved(parsed.value);
      setSaveState("saved");
    } catch {
      setSaveState("failed");
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <LayerCard className="flex flex-col gap-6 p-6" data-assistant-setting="">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div
            className={`flex max-w-[60ch] flex-col gap-1 ${
              assistant === null || locked || saveState === "saving" ? "" : "cursor-pointer"
            }`}
            onClick={() => {
              if (assistant === null || locked || saveState === "saving") return;
              void switchAssistant(!assistant.enabled);
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 font-semibold text-ink">Assistant panel</h2>
              {locked ? <InfoBadge>Set in code</InfoBadge> : null}
            </div>
            <p className="m-0 text-sm leading-6 text-ink-muted">
              {locked ? (
                <>
                  This app sets the panel in code, so the switch is locked. Change{" "}
                  <code className="font-mono">frame.assistant.enabled</code> in service.yaml to
                  change it.
                </>
              ) : (
                "Shows the assistant on the right of every page of this app, for everyone at their next page load. People sign in to the assistant separately; turning it off ends no one's session there."
              )}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Switch
              aria-label="Assistant panel"
              checked={assistant?.enabled ?? false}
              disabled={assistant === null || locked || saveState === "saving"}
              label={assistant?.enabled ? "On" : "Off"}
              onCheckedChange={(enabled) => void switchAssistant(enabled)}
              size="lg"
              variant="neutral"
            />
          </div>
        </div>
        {saveState === "saved" ? (
          <span>
            <InfoBadge>Saved</InfoBadge>
          </span>
        ) : null}
        {saveState === "failed" ? (
          <p className="m-0 text-sm text-ink" role="alert">
            The switch could not be saved. Confirm Access and D1 are configured, then try again.
          </p>
        ) : null}

        <div className="flex flex-col gap-1 border-t border-line pt-4">
          <h2 className="m-0 text-sm font-semibold text-ink">Address</h2>
          <p className="m-0 text-sm text-ink-muted">
            Set by whoever deploys the app. Read only here.
          </p>
          {origin === "" ? (
            <span>
              <AbsentBadge>Not set up</AbsentBadge>
            </span>
          ) : (
            <code className="font-mono text-sm text-ink">{origin}</code>
          )}
        </div>
      </LayerCard>

      <LayerCard className="flex flex-col gap-3 p-6">
        <h2 className="m-0 font-semibold text-ink">Also set in code</h2>
        <p className="m-0 max-w-2xl text-sm leading-6 text-ink-muted">
          For apps that should never show the panel, or always should, set it in the app's
          service.yaml. When it is set there, the code wins and the switch above shows as locked.
        </p>
        <CodeBlock
          code={`frame:
  assistant:
    enabled: true   # false hides the panel in every environment
    origin: https://assistant.example.com`}
          label="the service.yaml setting"
          language="YAML"
        />
      </LayerCard>
    </div>
  );
}
