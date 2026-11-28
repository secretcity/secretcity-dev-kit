import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { DOCK_READY_TIMEOUT_MS, nextDockConnection } from "./dock-connection.ts";
import {
  ASSISTANT_PANEL_WIDTH,
  AssistantConnectionBadge,
  AssistantPanel,
  AssistantSignedOut,
  DOCK_OPEN_WIDTH,
  assistantPanelState,
  type AssistantPanelProps,
} from "./assistant-panel.tsx";
import {
  APPROVE_BUTTON_CLASSES,
  AssistantApproval,
  AssistantToolCall,
} from "./assistant-conversation.tsx";
import { COLOR_TOKENS } from "./color-tokens.ts";
import { contrastRatio } from "./contrast.ts";

function draw(props: Partial<AssistantPanelProps> = {}) {
  return renderToStaticMarkup(
    <AssistantPanel
      appId="ops"
      appName="Ops"
      origin=""
      onOpenChange={() => undefined}
      open={false}
      route="/checks"
      {...props}
    />,
  );
}

test("the dock is Kumo's Sidebar on the right: 57px closed, 520px open, twice the open rail", () => {
  expect(ASSISTANT_PANEL_WIDTH).toBe("520px");
  expect(DOCK_OPEN_WIDTH).toBe(ASSISTANT_PANEL_WIDTH);
  const closed = draw();
  expect(closed).toContain('data-side="right"');
  expect(closed).toContain("--sidebar-width:520px");
  expect(closed).toContain("--sidebar-width-icon:57px");
  expect(closed).toMatch(
    /<aside [^>]*data-state="collapsed"[^>]*style="width:var\(--sidebar-width-icon\)"/,
  );
  const open = draw({ open: true });
  expect(open).toMatch(
    /<aside [^>]*data-state="expanded"[^>]*style="width:var\(--sidebar-width\)"/,
  );
});

test("under 1,280px the open dock lies over the content: its rail keeps the column", () => {
  const open = draw({ open: true });
  const aside = /<aside [^>]*>/.exec(open)?.[0] ?? "";
  expect(aside).toContain("md:max-xl:w-(--sidebar-width-icon)!");
  const container = /<div data-sidebar="content-container"[^>]*>/.exec(open)?.[0] ?? "";
  for (const name of [
    "md:max-xl:fixed",
    "md:max-xl:inset-y-0",
    "md:max-xl:right-0",
    "md:max-xl:z-40",
  ]) {
    expect(container).toContain(name);
  }
});

test("closed, the dock is a rail with one icon and no frame", () => {
  const closed = draw({ origin: "https://os.example.test" });
  expect(closed).not.toContain("<iframe");
  expect(closed).not.toContain("os.example.test");
  expect(closed.match(/<button /g)).toHaveLength(1);
  expect(closed).toContain('aria-expanded="false" aria-label="Open Assistant"');
  expect(closed).not.toContain("Signed in as");
});

test("open with no origin configured, the body says Not connected and renders no iframe", () => {
  for (const origin of ["", "   ", "https://os.example.test/chat", "https://*.example.test", "*"]) {
    const open = draw({ open: true, origin });
    expect(open, origin).not.toContain("<iframe");
    expect(open, origin).toContain('data-frame-dock-state="not-connected"');
    expect(open, origin).toContain("Not connected");
    expect(open, origin).not.toContain("Open in a new tab");
  }
});

test("open with an origin, the body is one iframe whose source is that origin and nothing else", () => {
  const open = draw({ open: true, origin: "https://os.example.test", signedInAs: "Ada" });
  const frames = open.match(/<iframe [^>]*>/g) ?? [];
  expect(frames).toHaveLength(1);
  const frame = frames[0] ?? "";
  expect(frame).toContain('src="https://os.example.test/"');
  expect(frame).toContain('title="Assistant"');
  expect(frame).toContain('referrerPolicy="strict-origin"');
  // The frame cannot navigate the app's own window.
  expect(frame).toContain("sandbox=");
  expect(frame).not.toContain("allow-top-navigation");
  // The page puts nothing about itself in the address: context goes by postMessage.
  expect(frame).not.toMatch(/src="[^"]*[?#]/);
  expect(open).not.toContain(">Not connected<");
  // Every address in the dock is on that one origin.
  const addresses = [...open.matchAll(/(?:src|href)="([^"]*)"/g)].map((match) => match[1]);
  expect(addresses).toEqual(["https://os.example.test/", "https://os.example.test/"]);
});

test("the open dock has a header row with the title and the current app, and a footer row", () => {
  const open = draw({ open: true, origin: "https://os.example.test", signedInAs: "Ada" });
  const header = open.slice(
    open.indexOf('data-sidebar="header"'),
    open.indexOf('data-frame-row="body"'),
  );
  expect(header).toMatch(/<h2[^>]*>Assistant<\/h2>/);
  expect(header).toMatch(/data-kumo-component="Badge"[^>]*>Ops<\/span>/);
  expect(header).toContain(">Connecting<");
  expect(header).toContain('aria-expanded="true" aria-label="Close Assistant"');
  const footer = open.slice(open.indexOf('data-sidebar="footer"'));
  expect(footer).toContain("Signed in as Ada");
  expect(footer).toMatch(/<a [^>]*href="https:\/\/os\.example\.test\/"[^>]*>Open in a new tab/);
  expect(footer).toContain('rel="noopener noreferrer"');
  for (const row of ["header", "footer"]) {
    const tag = new RegExp(`<div [^>]*data-frame-row="${row}"[^>]*>`).exec(open)?.[0] ?? "";
    expect(tag.split(/[\s"]/), row).toContain("h-16");
  }
});

test("while the chat has not answered, the frame is drawn out of sight and the dock says Connecting", () => {
  const open = draw({ open: true, origin: "https://os.example.test" });
  const frame = /<iframe [^>]*>/.exec(open)?.[0] ?? "";
  expect(frame).toContain('class="hidden"');
  expect(open).toContain('data-frame-dock-state="waiting"');
  expect(open).toContain("Loading the assistant");
  expect(open).not.toContain('data-frame-dock-state="signed-out"');
});

test("the frame's sandbox is the least a chat needs: no top navigation, no escape for its popups", () => {
  const open = draw({ open: true, origin: "https://os.example.test" });
  const sandbox = /sandbox="([^"]*)"/.exec(open)?.[1]?.split(" ") ?? [];
  expect(sandbox).toEqual(["allow-scripts", "allow-same-origin", "allow-forms", "allow-popups"]);
});

test("the connection waits for ready, and only a wait can time out into signed-out", () => {
  expect(DOCK_READY_TIMEOUT_MS).toBeGreaterThanOrEqual(5000);
  expect(nextDockConnection("waiting", "ready")).toBe("connected");
  expect(nextDockConnection("waiting", "timed-out")).toBe("signed-out");
  // A late answer still connects; a timer that fires late does not disconnect.
  expect(nextDockConnection("signed-out", "ready")).toBe("connected");
  expect(nextDockConnection("connected", "timed-out")).toBe("connected");
  expect(nextDockConnection("signed-out", "timed-out")).toBe("signed-out");
  expect(nextDockConnection("signed-out", "retry")).toBe("waiting");
  expect(nextDockConnection("connected", "retry")).toBe("waiting");
});

test("signed out, the dock says so and offers the chat in its own tab and a retry", () => {
  const html = renderToStaticMarkup(
    <AssistantSignedOut
      onRetry={() => undefined}
      origin="https://os.example.test"
      title="Assistant"
    />,
  );
  expect(html).toContain('data-frame-dock-state="signed-out"');
  expect(html).toContain("Sign in to the assistant");
  expect(html).toMatch(
    /<a [^>]*href="https:\/\/os\.example\.test\/"[^>]*>Open the assistant in a new tab/,
  );
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).toMatch(/<button[^>]*>(?:<[^>]*>)*Try again/);
  expect(html).not.toContain("<iframe");
});

test("each panel state follows from the switch, the origin and the connection", () => {
  const origin = "https://assistant.example.test";
  expect(assistantPanelState({ enabled: false, origin, connection: "connected" })).toBe("off");
  expect(assistantPanelState({ enabled: false, origin: "", connection: "waiting" })).toBe("off");
  for (const unset of [
    "",
    "https://assistant.example.test/chat",
    "http://assistant.example.test",
  ]) {
    expect(assistantPanelState({ enabled: true, origin: unset, connection: "connected" })).toBe(
      "not-set-up",
    );
  }
  expect(assistantPanelState({ enabled: true, origin, connection: "waiting" })).toBe("connecting");
  expect(assistantPanelState({ enabled: true, origin, connection: "signed-out" })).toBe(
    "signed-out",
  );
  expect(assistantPanelState({ enabled: true, origin, connection: "connected" })).toBe("connected");
});

test("the header pill names each state in its meaning's colour: health, information, absence", () => {
  const pill = (state: Parameters<typeof AssistantConnectionBadge>[0]["state"]) =>
    renderToStaticMarkup(<AssistantConnectionBadge state={state} />);
  expect(pill("connected")).toContain("Connected");
  expect(pill("connected")).toContain("bg-data-good-wash");
  expect(pill("signed-out")).toContain("Signed out");
  expect(pill("signed-out")).toContain("bg-data-warning-wash");
  expect(pill("connecting")).toContain("bg-info-wash");
  expect(pill("not-set-up")).toContain("Not connected");
  expect(pill("off")).toContain("Off");
  // None of them is the brand red: that is kept for "Needs you".
  for (const state of ["connected", "signed-out", "connecting", "not-set-up", "off"] as const) {
    expect(pill(state)).not.toContain("bg-brand");
  }
});

test("open with no origin, the header says Not connected", () => {
  const open = draw({ open: true });
  const header = open.slice(0, open.indexOf('data-frame-row="body"'));
  expect(header).toContain(">Not connected<");
});

test("the panel names no product: its default title and words are generic", () => {
  const html = [
    draw({ open: true }),
    draw({ open: true, origin: "https://assistant.example.test" }),
    renderToStaticMarkup(
      <AssistantSignedOut
        onRetry={() => undefined}
        origin="https://a.example.test"
        title="Assistant"
      />,
    ),
  ].join("");
  expect(html).not.toMatch(/\bchat\b/i);
});

test("a tool call is labelled Reads in information blue or Changes in change violet", () => {
  const reads = renderToStaticMarkup(
    <AssistantToolCall name="get_metrics" summary="Service A, last 6 hours" toolClass="reads" />,
  );
  expect(reads).toContain("get_metrics");
  expect(reads).toContain(">Reads<");
  expect(reads).toContain("bg-info-wash");
  const changes = renderToStaticMarkup(
    <AssistantToolCall name="rollout.pause" toolClass="changes" />,
  );
  expect(changes).toContain(">Changes<");
  expect(changes).toContain("bg-change-wash");
  expect(reads + changes).not.toContain("bg-brand");
});

test("an approval's one red is the Needs you pill; Approve is solid ink, not red", () => {
  const html = renderToStaticMarkup(
    <AssistantApproval
      action="Pause the v5 rollout of Service A at 40%."
      onApprove={() => undefined}
      onDecline={() => undefined}
      reversal="Can be resumed"
      tool="rollout.pause"
    />,
  );
  expect(html).toContain("Needs you");
  expect(html.match(/bg-brand/g)).toHaveLength(1);
  expect(html).toContain(">Changes<");
  expect(html).toContain("rollout.pause · Can be resumed");
  expect(html).toMatch(/<button[^>]*bg-inverse[^>]*>(?:<[^>]*>)*Approve/);
  expect(html).toContain("Decline");
  expect(html).toContain("Nothing changes until you approve.");
});

test("Approve's label is on-inverse on inverse: Kumo's text colour and hover tint do not win", () => {
  const html = renderToStaticMarkup(
    <AssistantApproval
      action="Pause the rollout."
      onApprove={() => undefined}
      onDecline={() => undefined}
      tool="rollout.pause"
    />,
  );
  const approve = /<button[^>]*>(?:<[^>]*>)*Approve/.exec(html)?.[0] ?? "";
  const classes = (/class="([^"]*)"/.exec(approve)?.[1] ?? "").split(/\s+/);
  expect(classes).toContain("!text-on-inverse");
  expect(classes).toContain("bg-inverse");
  expect(classes).toContain("not-disabled:hover:bg-inverse");
  // Kumo's secondary variant classes that hid the label are merged away.
  expect(classes).not.toContain("!text-kumo-default");
  expect(classes).not.toContain("bg-kumo-base");
  expect(classes).not.toContain("not-disabled:hover:bg-kumo-tint");
  expect(classes.filter((name) => /^!?text-(?!sm|xs|base)/.test(name))).toEqual([
    "!text-on-inverse",
  ]);
  expect(APPROVE_BUTTON_CLASSES.split(" ")).toEqual(
    expect.arrayContaining(["!text-on-inverse", "bg-inverse"]),
  );
  // The tokens are global, so the secretcity and Kumo presets share them; both modes read well.
  for (const mode of ["light", "dark"] as const) {
    expect(
      contrastRatio(COLOR_TOKENS["on-inverse"][mode], COLOR_TOKENS.inverse[mode]),
      mode,
    ).toBeGreaterThanOrEqual(4.5);
  }
});
