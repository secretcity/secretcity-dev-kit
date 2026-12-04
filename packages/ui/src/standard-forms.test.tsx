import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AssetRef } from "./asset-ref.tsx";
import {
  atlasEntryHref,
  FrameSettingsProvider,
  parseFrameOrigin,
  type FrameSettings,
} from "./frame-settings.tsx";
import { Time } from "./time.tsx";
import { Duration, Value } from "./value.tsx";

const settings: FrameSettings = {
  appId: "kit",
  atlasUrl: "https://atlas.example.test",
  dockOrigin: "",
};
const NOW = "2026-11-13T03:18:05Z"; // 14:18:05 in Melbourne

function inFrame(node: React.ReactNode, frame: FrameSettings = settings) {
  return renderToStaticMarkup(
    <FrameSettingsProvider settings={frame}>{node}</FrameSettingsProvider>,
  );
}

test("a value is the number in semibold tabular figures, then the unit smaller and muted", () => {
  const html = renderToStaticMarkup(<Value unit="ms" value={41} />);
  expect(html).toBe(
    '<span class="font-semibold whitespace-nowrap text-ink tabular-nums" data-standard-form="value" title="41 ms">41<span class="text-[0.92em] font-normal text-ink-muted"> ms</span></span>',
  );
});

test("a value has no box and no colour of its own", () => {
  const html = renderToStaticMarkup(<Value unit="Gb/s" value={2.5} />);
  expect(html).not.toMatch(/border|bg-|rounded|data-(good|critical|warning)/);
});

test("a compact value carries its suffix on the number and needs no unit", () => {
  expect(renderToStaticMarkup(<Value compact={true} value={18_400} />)).toContain(">18.4k</span>");
});

test("a percent sign follows the number with no space; a missing reading shows no unit", () => {
  expect(renderToStaticMarkup(<Value unit="%" value={1.2} />)).toContain(
    '1.2<span class="text-[0.92em] font-normal text-ink-muted">%</span>',
  );
  const missing = renderToStaticMarkup(<Value unit="ms" value={null} />);
  expect(missing).toContain(">–</span>");
  expect(missing).not.toContain("\u2009ms");
  expect(missing).not.toContain("text-ink-muted");
});

test("a duration renders as a value", () => {
  expect(renderToStaticMarkup(<Duration seconds={88} />)).toBe(
    renderToStaticMarkup(<Value unit="s" value={88} />),
  );
  expect(renderToStaticMarkup(<Duration seconds={240} />)).toBe(
    renderToStaticMarkup(<Value unit="min" value={4} />),
  );
});

test("a time is a <time> in Melbourne time with the exact time in its title", () => {
  const html = renderToStaticMarkup(<Time at="2026-11-13T03:15:00Z" now={NOW} />);
  expect(html).toBe(
    '<time class="whitespace-nowrap text-ink-muted tabular-nums" data-standard-form="time" dateTime="2026-11-13T03:15:00.000Z" title="Fri 13 Nov 2026, 14:15:00 AEDT">3 min ago</time>',
  );
});

test("a time takes the clock and since forms, and an unreadable time is an en dash", () => {
  expect(renderToStaticMarkup(<Time at="2026-11-13T03:16:00Z" form="clock" now={NOW} />)).toContain(
    ">14:16</time>",
  );
  expect(renderToStaticMarkup(<Time at="2026-11-12T03:16:00Z" form="clock" now={NOW} />)).toContain(
    ">12 Nov, 14:16</time>",
  );
  expect(renderToStaticMarkup(<Time at="2026-11-13T03:16:00Z" form="since" now={NOW} />)).toContain(
    ">2 min · since 14:16</time>",
  );
  expect(renderToStaticMarkup(<Time at="never" now={NOW} />)).toContain(">–</span>");
});

test("an asset reference links its name, in bold ink, to its asset register entry", () => {
  const html = inFrame(<AssetRef entryId="node/paris-new" kindLabel="node" name="paris-new" />);
  expect(html).toContain('href="https://atlas.example.test/entries/node%2Fparis-new"');
  expect(html).toContain('data-atlas-entry="node/paris-new"');
  expect(html).toMatch(
    /<a class="shrink-0 whitespace-nowrap font-bold text-ink underline[^"]*"[^>]*>paris-new<\/a>/,
  );
  expect(html).toContain('<span class="min-w-0 font-normal text-ink-muted">node</span>');
});

test("with no entry id, or no asset register address, the name renders the same way without the link", () => {
  const noEntry = inFrame(<AssetRef name="paris-new" />);
  const noAtlas = inFrame(<AssetRef entryId="node/paris-new" name="paris-new" />, {
    ...settings,
    atlasUrl: "",
  });
  for (const html of [noEntry, noAtlas]) {
    expect(html).not.toContain("<a ");
    expect(html).toContain(
      '<span class="shrink-0 whitespace-nowrap font-bold text-ink">paris-new</span>',
    );
  }
  // Outside any frame there are no settings, so there is no link either.
  expect(
    renderToStaticMarkup(<AssetRef entryId="node/paris-new" name="paris-new" />),
  ).not.toContain("<a ");
});

test("the asset register link is built in one place and refuses what is not a web address", () => {
  expect(atlasEntryHref("https://atlas.example.test/", "a b")).toBe(
    "https://atlas.example.test/entries/a%20b",
  );
  expect(atlasEntryHref("https://atlas.example.test", undefined)).toBeNull();
  expect(atlasEntryHref("https://atlas.example.test", "  ")).toBeNull();
  expect(atlasEntryHref("", "node/paris-new")).toBeNull();
  expect(atlasEntryHref("javascript:alert(1)", "x")).toBeNull();
});

test("a frame origin is an https origin and nothing after it", () => {
  expect(parseFrameOrigin("https://os.example.test")).toBe("https://os.example.test");
  expect(parseFrameOrigin("https://os.example.test:8443")).toBe("https://os.example.test:8443");
  expect(parseFrameOrigin(" https://os.example.test ")).toBe("https://os.example.test");
  for (const refused of [
    "",
    "https://os.example.test/",
    "https://os.example.test/chat",
    "https://*.example.test",
    "http://os.example.test",
    "http://localhost:8787",
    "http://127.0.0.1:8787",
    "https://localhost",
    "https://10.0.0.5",
    "https://user:pass@os.example.test",
    "os.example.test",
    "javascript:alert(1)",
    "*",
  ]) {
    expect(parseFrameOrigin(refused), refused).toBeNull();
  }
});
