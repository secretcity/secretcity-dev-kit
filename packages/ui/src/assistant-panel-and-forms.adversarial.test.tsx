// Adversarial cases for the assistant panel's frame, health words and the standard forms.
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { HealthBadge } from "./badges.tsx";
import { readDockFrameMessage } from "./dock-messages.ts";
import { AssistantPanel } from "./assistant-panel.tsx";
import { parseFrameOrigin } from "./frame-settings.tsx";
import { Duration } from "./value.tsx";

const ORIGIN = "https://os.example.test";

function openDock() {
  return renderToStaticMarkup(
    <AssistantPanel
      appId="ops"
      appName="Ops"
      origin={ORIGIN}
      onOpenChange={() => undefined}
      open={true}
      route="/checks"
    />,
  );
}

test("positive control: the dock frame never gets top navigation", () => {
  const sandbox = /sandbox="([^"]*)"/.exec(openDock())?.[1] ?? "";
  expect(sandbox).not.toMatch(/allow-top-navigation/);
});

test("the dock frame's sandbox grants no more than a chat needs (no escape from the sandbox)", () => {
  const sandbox = (/sandbox="([^"]*)"/.exec(openDock())?.[1] ?? "").split(/\s+/);
  expect(sandbox).not.toContain("allow-popups-to-escape-sandbox");
});

test("positive control: a message from a lookalike origin or another window is ignored", () => {
  const frame = {};
  expect(
    readDockFrameMessage(
      { origin: `${ORIGIN}.evil.test`, source: frame, data: { type: "secretcity.dock.ready" } },
      ORIGIN,
      frame,
    ),
  ).toBeNull();
  expect(
    readDockFrameMessage(
      { origin: ORIGIN, source: {}, data: { type: "secretcity.dock.ready" } },
      ORIGIN,
      frame,
    ),
  ).toBeNull();
  expect(parseFrameOrigin("https://os.example.test:443")).toBeNull();
  expect(parseFrameOrigin("https://user@os.example.test")).toBeNull();
});

test("a health badge never says another health's word (Down drawn green as 'Down', Healthy drawn red)", () => {
  const html = renderToStaticMarkup(<HealthBadge health="down" label="Healthy" />);
  expect(html).not.toContain(">Healthy<");
});

test("a duration that is not a number is a missing reading (en dash), not 0 s", () => {
  const html = renderToStaticMarkup(<Duration seconds={Number.NaN} />);
  expect(html).toContain("–");
});
