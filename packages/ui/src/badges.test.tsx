import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import {
  AbsentBadge,
  BADGE_LOOKS,
  ChangeBadge,
  CountBadge,
  GoodScaleBadge,
  HEALTH_VALUES,
  HealthBadge,
  healthWord,
  InfoBadge,
  KindBadge,
  LIFECYCLE_VALUES,
  LifecycleBadge,
  NeedsYouBadge,
  SEVERITY_VALUES,
  SeverityBadge,
  VersionBadge,
  VersionChange,
} from "./badges.tsx";
import { ChangedBlock, TextAdded, TextRemoved } from "./changed-text.tsx";

// Tailwind names three tokens differently, so Kumo's own red palette keeps working.
const UTILITY: Readonly<Record<string, string>> = {
  red: "brand",
  "on-red": "on-brand",
};
const utility = (token: string) => UTILITY[token] ?? token;

/** The classes of the badge's root element; React escapes `&` and `>` in an attribute. */
const classesOf = (html: string) =>
  (/class="([^"]*)"/.exec(html)?.[1] ?? "")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .split(/\s+/);

test("every badge is Kumo's Badge and keeps its pill", () => {
  const drawn = [
    ...HEALTH_VALUES.map((health) => <HealthBadge health={health} key={health} />),
    ...SEVERITY_VALUES.map((severity) => <SeverityBadge severity={severity} key={severity} />),
    ...LIFECYCLE_VALUES.map((stage) => <LifecycleBadge stage={stage} key={stage} />),
    <GoodScaleBadge key="good" step={1}>
      Proven
    </GoodScaleBadge>,
    <CountBadge count={3} key="count" />,
    <KindBadge key="kind">Pull request</KindBadge>,
    <NeedsYouBadge key="needs" />,
  ];
  for (const badge of drawn) {
    const html = renderToStaticMarkup(badge);
    expect(html).toMatch(/^<span data-kumo-component="Badge"/);
    expect(classesOf(html)).toContain("rounded-full");
  }
});

test("every look's classes are its fill and text tokens, so the contrast table checks what is drawn", () => {
  for (const [name, look] of Object.entries(BADGE_LOOKS)) {
    const classes = look.className.split(" ");
    expect(classes, name).toContain(`bg-${utility(look.fill)}`);
    expect(classes, name).toContain(`text-${utility(look.text)}`);
    // No colour by hand: every colour class names a token, and none is a literal.
    expect(look.className, name).not.toMatch(/#|rgb|hsl|kumo/);
  }
});

test("health is a dot and a word in green, yellow or red; unknown is an outline with a muted dot", () => {
  const expected = {
    healthy: ["Healthy", "bg-data-good-wash", "[&>span:first-child]:bg-data-good"],
    degraded: ["Degraded", "bg-data-warning-wash", "[&>span:first-child]:bg-data-warning"],
    down: ["Down", "bg-data-critical-wash", "[&>span:first-child]:bg-data-critical"],
    unknown: ["Unknown", "bg-surface", "[&>span:first-child]:bg-ink-muted"],
  } as const;
  for (const health of HEALTH_VALUES) {
    const html = renderToStaticMarkup(<HealthBadge health={health} />);
    const [word, fill, dot] = expected[health];
    expect(html).toContain(`${word}</span>`);
    expect(classesOf(html)).toContain(fill);
    expect(classesOf(html)).toContain(dot);
    // Kumo's dot: the first child, hidden from assistive technology; the word carries the state.
    expect(html).toMatch(/<span aria-hidden="true" class="[^"]*rounded-full/);
    expect(classesOf(html)).toContain("text-ink");
  }
  // A tinted pill has no edge; only unknown keeps Kumo's ring, in `line`.
  expect(classesOf(renderToStaticMarkup(<HealthBadge health="down" />))).not.toContain("ring");
  expect(classesOf(renderToStaticMarkup(<HealthBadge health="unknown" />))).toContain("ring");
});

test("a health badge can carry a more exact word but never another colour", () => {
  const html = renderToStaticMarkup(<HealthBadge health="degraded" label="Recovering" />);
  expect(html).toContain("Recovering");
  expect(classesOf(html)).toContain("bg-data-warning-wash");
});

test("severity starts at the danger red and never takes the theme red", () => {
  const fills = SEVERITY_VALUES.map((severity) => {
    const html = renderToStaticMarkup(<SeverityBadge severity={severity} />);
    expect(html).toContain(`>${severity}</span>`);
    return classesOf(html).filter((name) => name.startsWith("bg-"));
  });
  expect(fills).toEqual([
    ["bg-data-critical"],
    ["bg-data-serious"],
    ["bg-data-warning"],
    ["bg-surface"],
  ]);
  const p1 = classesOf(renderToStaticMarkup(<SeverityBadge severity="P1" />));
  expect(p1).toContain("text-on-brand");
  expect(p1).not.toContain("bg-brand");
  for (const severity of ["P2", "P3"] as const) {
    expect(classesOf(renderToStaticMarkup(<SeverityBadge severity={severity} />))).toContain(
      "text-data-on-fill",
    );
  }
});

test("a good scale starts at green and fades, never yellow or red", () => {
  const fills = ([1, 2, 3] as const).map((step) =>
    classesOf(renderToStaticMarkup(<GoodScaleBadge step={step}>Step</GoodScaleBadge>)).filter(
      (name) => name.startsWith("bg-"),
    ),
  );
  expect(fills).toEqual([["bg-data-good"], ["bg-data-good-soft"], ["bg-data-good-faint"]]);
});

test("lifecycle is information, so it is blue: Live solid, Onboarding tinted, Planned an outline", () => {
  const html = LIFECYCLE_VALUES.map((stage) =>
    renderToStaticMarkup(<LifecycleBadge stage={stage} />),
  );
  expect(html[0]).toContain("Live");
  expect(classesOf(html[0] ?? "")).toContain("bg-info");
  expect(classesOf(html[0] ?? "")).toContain("text-on-info");
  expect(html[1]).toContain("Onboarding");
  expect(classesOf(html[1] ?? "")).toContain("bg-info-wash");
  expect(html[2]).toContain("Planned");
  expect(classesOf(html[2] ?? "")).toContain("border");
  expect(classesOf(html[2] ?? "")).toContain("text-ink-muted");
  expect(html.join("")).not.toMatch(/bg-data-|bg-brand|bg-inverse/);
});

test("grey is never emphasis: no badge is grey or solid ink, and the outline is for absence and P4", () => {
  for (const [name, look] of Object.entries(BADGE_LOOKS)) {
    expect(["inverse", "surface-raised", "ink", "ink-muted", "line"], name).not.toContain(
      look.fill,
    );
  }
  const outlined = Object.entries(BADGE_LOOKS)
    .filter(([, look]) => look.fill === "surface")
    .map(([name]) => name);
  expect(outlined).toEqual(["health unknown", "severity P4", "absent"]);
  expect(classesOf(renderToStaticMarkup(<AbsentBadge>Not started</AbsentBadge>))).toContain(
    "text-ink-muted",
  );
});

test("information is blue: a tint for what is, solid for the one that is current", () => {
  const tint = classesOf(renderToStaticMarkup(<InfoBadge>Triage</InfoBadge>));
  expect(tint).toContain("bg-info-wash");
  expect(tint).toContain("text-info-text");
  const solid = classesOf(renderToStaticMarkup(<InfoBadge current={true}>Fix</InfoBadge>));
  expect(solid).toContain("bg-info");
  expect(solid).toContain("text-on-info");
  expect(classesOf(renderToStaticMarkup(<KindBadge>Pull request</KindBadge>))).toContain(
    "bg-info-wash",
  );
});

test("a count is a blue pill in tabular figures, with what it counts", () => {
  const html = renderToStaticMarkup(<CountBadge count={12400} label="requests" />);
  expect(html).toContain(">12,400 requests</span>");
  expect(classesOf(html)).toContain("tabular-nums");
  expect(classesOf(html)).toContain("bg-info-wash");
  expect(
    classesOf(renderToStaticMarkup(<CountBadge count={32} current={true} label="live" />)),
  ).toContain("bg-info");
});

test("a version reads v4 in the tint, says when it is in use, and a trial is violet", () => {
  const plain = renderToStaticMarkup(<VersionBadge version={3} />);
  expect(plain).toContain(">v3</span>");
  expect(classesOf(plain)).toContain("bg-info-wash");
  const inUse = renderToStaticMarkup(<VersionBadge state="in-use" version="v4" />);
  expect(inUse).toContain(">v4 in use</span>");
  expect(classesOf(inUse)).toContain("bg-info");
  const trial = renderToStaticMarkup(<VersionBadge state="trial" version="V5" />);
  expect(trial).toContain(">v5 trial</span>");
  expect(classesOf(trial)).toContain("bg-change-wash");
});

test("two versions compared are a pair with an arrow, so the direction reads without colour", () => {
  const html = renderToStaticMarkup(<VersionChange from={4} to={5} />);
  expect(html.indexOf(">v4<")).toBeLessThan(html.indexOf("\u2192"));
  expect(html.indexOf("\u2192")).toBeLessThan(html.indexOf(">v5<"));
  expect(html).toContain('<span class="sr-only">to</span>');
  expect(html).toMatch(/bg-info-wash[^>]*>v4</);
  expect(html).toMatch(/bg-change-wash[^>]*>v5</);
});

test("change is violet, solid for what is new, and never green or red", () => {
  const fresh = classesOf(renderToStaticMarkup(<ChangeBadge fresh={true}>New</ChangeBadge>));
  expect(fresh).toContain("bg-change");
  expect(fresh).toContain("text-on-change");
  const edited = renderToStaticMarkup(<ChangeBadge>3 changes</ChangeBadge>);
  expect(classesOf(edited)).toContain("bg-change-wash");
  expect(classesOf(edited)).toContain("text-change-text");
  expect(edited).not.toMatch(/data-good|data-critical|bg-brand/);
});

test("added text is an ins and removed text a del, styled by class and not by colour utilities", () => {
  const html = renderToStaticMarkup(
    <ChangedBlock>
      The play ran <TextRemoved>without anyone touching it</TextRemoved>{" "}
      <TextAdded>hands-free</TextAdded>.
    </ChangedBlock>,
  );
  expect(html).toBe(
    '<div class="changed-block">The play ran <del class="text-removed">without anyone touching it</del> <ins class="text-added">hands-free</ins>.</div>',
  );
});

test("needs you is the one badge in the theme red", () => {
  const html = renderToStaticMarkup(<NeedsYouBadge />);
  expect(html).toContain("Needs you");
  expect(classesOf(html)).toContain("bg-brand");
  const usesThemeRed = Object.entries(BADGE_LOOKS)
    .filter(([, look]) => look.fill === "red")
    .map(([name]) => name);
  expect(usesThemeRed).toEqual(["needs you"]);
  const counted = renderToStaticMarkup(<NeedsYouBadge count={1} />);
  expect(counted).toContain('<span aria-hidden="true">1</span>');
  expect(counted).toContain("1 needs you");
});

test("a health badge's word never contradicts its colour", () => {
  // Its own word, a more exact word for the same health, or a word of the product's own: kept.
  expect(healthWord("degraded")).toBe("Degraded");
  expect(healthWord("degraded", "Recovering")).toBe("Recovering");
  expect(healthWord("down", " Unreachable ")).toBe("Unreachable");
  expect(healthWord("healthy", "Serving")).toBe("Serving");
  // A word that means another health: dropped for the health's own word.
  expect(healthWord("down", "Healthy")).toBe("Down");
  expect(healthWord("down", "UP")).toBe("Down");
  expect(healthWord("healthy", "Down")).toBe("Healthy");
  expect(healthWord("healthy", "degraded")).toBe("Healthy");
  expect(healthWord("unknown", "Operational")).toBe("Unknown");
  expect(healthWord("degraded", "")).toBe("Degraded");
  const html = renderToStaticMarkup(<HealthBadge health="down" label="Healthy" />);
  expect(html).toContain("Down</span>");
  expect(html).not.toContain("Healthy");
  expect(classesOf(html)).toContain("bg-data-critical-wash");
});

test("a wrapper replaces Kumo's own fill class, so the theme's rules for a bare Badge never reach it", () => {
  const drawn = [
    ...HEALTH_VALUES.map((health) => <HealthBadge health={health} key={health} />),
    ...SEVERITY_VALUES.map((severity) => <SeverityBadge severity={severity} key={severity} />),
    ...LIFECYCLE_VALUES.map((stage) => <LifecycleBadge stage={stage} key={stage} />),
    <GoodScaleBadge key="good" step={1}>
      Proven
    </GoodScaleBadge>,
    <CountBadge count={3} current={true} key="count" />,
    <KindBadge key="kind">Pull request</KindBadge>,
    <InfoBadge key="info">Triage</InfoBadge>,
    <VersionBadge key="version" state="trial" version={5} />,
    <ChangeBadge fresh={true} key="change">
      New
    </ChangeBadge>,
    <AbsentBadge key="absent">Not started</AbsentBadge>,
    <NeedsYouBadge key="needs" />,
  ];
  for (const badge of drawn) {
    const classes = classesOf(renderToStaticMarkup(badge));
    expect(classes.filter((name) => /^bg-kumo-|^text-(white|black)$/.test(name))).toEqual([]);
  }
});
