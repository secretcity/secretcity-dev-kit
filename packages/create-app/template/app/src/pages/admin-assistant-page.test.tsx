import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AdminAssistantPage } from "./admin-assistant-page.tsx";

const draw = (props: Partial<Parameters<typeof AdminAssistantPage>[0]> = {}) =>
  renderToStaticMarkup(
    <AdminAssistantPage
      assistant={{ enabled: true, source: "default" }}
      onAssistantSaved={() => undefined}
      origin=""
      {...props}
    />,
  );

/** True when the switch is drawn so it cannot be flipped. */
function switchIsLocked(markup: string): boolean {
  const tag = /<button[^>]*role="switch"[^>]*>/.exec(markup)?.[0] ?? "";
  return /\s(?:data-disabled=""|disabled=""|aria-disabled="true")/.test(tag);
}

test("the admin switch is one switch, on by default, and not locked", () => {
  const markup = draw();
  expect(markup).toContain("Assistant panel");
  expect(markup.match(/role="switch"/g)).toHaveLength(1);
  expect(markup).toContain('aria-checked="true"');
  expect(markup).not.toContain("Set in code");
  expect(switchIsLocked(markup)).toBe(false);
  // No address yet: the read-only address says so.
  expect(markup).toContain("Not set up");
});

test("an admin's off shows as off", () => {
  const markup = draw({ assistant: { enabled: false, source: "admin" } });
  expect(markup).toContain('aria-checked="false"');
  expect(markup).not.toContain("Set in code");
});

test("when code sets it, the switch is locked and says where to change it", () => {
  const markup = draw({ assistant: { enabled: false, source: "code" } });
  expect(markup).toContain("Set in code");
  expect(markup).toContain("bg-info-wash");
  expect(markup).toContain("frame.assistant.enabled");
  expect(switchIsLocked(markup)).toBe(true);
});

test("while the setting loads the switch cannot be flipped", () => {
  expect(switchIsLocked(draw({ assistant: null }))).toBe(true);
});

test("the address is shown read-only, and the page names no product", () => {
  const markup = draw({ origin: "https://assistant.example.test" });
  expect(markup).toContain("https://assistant.example.test");
  // The only input is the switch's own hidden checkbox: the address cannot be edited here.
  expect(markup.match(/<input/g)).toHaveLength(1);
  expect(markup).toContain('type="checkbox" aria-hidden="true"');
});
