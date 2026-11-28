import type { ReactNode } from "react";
import { Badge, type BadgeVariant } from "@cloudflare/kumo/components/badge";
import type { ColorTokenName } from "./color-tokens.ts";

/**
 * How one badge is drawn: the Kumo `Badge` variant it starts from, the classes that fix its fill
 * and text on top, and the tokens those classes resolve to. `token-contrast.test.ts` computes the
 * contrast of `text` on `fill` for every look, and `badges.test.tsx` holds `className` to the same
 * tokens, so a badge cannot be drawn in a pair that was not checked.
 */
export interface BadgeLook {
  /** The Kumo `Badge` variant underneath. */
  readonly variant: BadgeVariant;
  /** Kumo's `dot` appearance: a coloured dot before the word. Health badges only. */
  readonly dot?: ColorTokenName;
  /** Classes on top of the Kumo variant. Tailwind reads these literals, so they are written out. */
  readonly className: string;
  /** The token of the pill's fill. */
  readonly fill: ColorTokenName;
  /** The token of the text. */
  readonly text: ColorTokenName;
}

/** A condition an asset can be in. Health is always green, yellow or red; unknown has no colour. */
export type Health = "healthy" | "degraded" | "down" | "unknown";

/** Incident priority, P1 the worst. Written P1 to P4, never SEV1 to SEV4. */
export type Severity = "P1" | "P2" | "P3" | "P4";

/** A step of a scale where every step is good: 1 the best. */
export type GoodScaleStep = 1 | 2 | 3;

/** Where a thing is in its life. Not health: a thing can be live and down. */
export type Lifecycle = "live" | "onboarding" | "planned";

const HEALTH_LOOKS: Readonly<Record<Health, BadgeLook & { readonly word: string }>> = {
  healthy: {
    word: "Healthy",
    variant: "success",
    dot: "data-good",
    className: "bg-data-good-wash text-ink ring-0 [&>span:first-child]:bg-data-good",
    fill: "data-good-wash",
    text: "ink",
  },
  degraded: {
    word: "Degraded",
    variant: "warning",
    dot: "data-warning",
    className: "bg-data-warning-wash text-ink ring-0 [&>span:first-child]:bg-data-warning",
    fill: "data-warning-wash",
    text: "ink",
  },
  down: {
    word: "Down",
    variant: "error",
    dot: "data-critical",
    className: "bg-data-critical-wash text-ink ring-0 [&>span:first-child]:bg-data-critical",
    fill: "data-critical-wash",
    text: "ink",
  },
  unknown: {
    word: "Unknown",
    variant: "neutral",
    dot: "ink-muted",
    className: "bg-surface text-ink ring-line [&>span:first-child]:bg-ink-muted",
    fill: "surface",
    text: "ink",
  },
};

const SEVERITY_LOOKS: Readonly<Record<Severity, BadgeLook>> = {
  P1: {
    variant: "red",
    className: "bg-data-critical text-on-brand",
    fill: "data-critical",
    text: "on-red",
  },
  P2: {
    variant: "orange",
    className: "bg-data-serious text-data-on-fill",
    fill: "data-serious",
    text: "data-on-fill",
  },
  P3: {
    variant: "orange",
    className: "bg-data-warning text-data-on-fill",
    fill: "data-warning",
    text: "data-on-fill",
  },
  P4: {
    variant: "outline",
    className: "bg-surface text-ink-muted",
    fill: "surface",
    text: "ink-muted",
  },
};

const GOOD_SCALE_LOOKS: Readonly<Record<GoodScaleStep, BadgeLook>> = {
  1: {
    variant: "green",
    className: "bg-data-good text-data-on-fill",
    fill: "data-good",
    text: "data-on-fill",
  },
  2: {
    variant: "green",
    className: "bg-data-good-soft text-ink",
    fill: "data-good-soft",
    text: "ink",
  },
  3: {
    variant: "green",
    className: "bg-data-good-faint text-ink",
    fill: "data-good-faint",
    text: "ink",
  },
};

/**
 * The two tones for what is not health or severity (owner rule, 13 Nov 2026, 17:45: grey is never
 * emphasis). Information is blue: a tint for what is, solid for the one that is current or in use.
 * Change is violet: new, edited, on trial, not yet kept. An outline is kept for a state of absence
 * that should recede, and for P4. No badge is grey or solid ink.
 */
const INFO_LOOKS: Readonly<Record<"tint" | "solid", BadgeLook>> = {
  tint: {
    variant: "info",
    className: "bg-info-wash text-info-text",
    fill: "info-wash",
    text: "info-text",
  },
  solid: { variant: "blue", className: "bg-info text-on-info", fill: "info", text: "on-info" },
};

const CHANGE_LOOKS: Readonly<Record<"tint" | "solid", BadgeLook>> = {
  tint: {
    variant: "purple",
    className: "bg-change-wash text-change-text",
    fill: "change-wash",
    text: "change-text",
  },
  solid: {
    variant: "purple",
    className: "bg-change text-on-change",
    fill: "change",
    text: "on-change",
  },
};

const ABSENT_LOOK: BadgeLook = {
  variant: "outline",
  className: "bg-surface text-ink-muted",
  fill: "surface",
  text: "ink-muted",
};

const LIFECYCLE_LOOKS: Readonly<Record<Lifecycle, BadgeLook & { readonly word: string }>> = {
  live: { ...INFO_LOOKS.solid, word: "Live" },
  onboarding: { ...INFO_LOOKS.tint, word: "Onboarding" },
  planned: { ...ABSENT_LOOK, word: "Planned" },
};

const NEEDS_YOU_LOOK: BadgeLook = {
  variant: "red",
  className: "bg-brand text-on-brand tabular-nums",
  fill: "red",
  text: "on-red",
};

/**
 * Every badge look by name, for the contrast test and the demo page. The wrappers below are the
 * only way an app draws one.
 */
export const BADGE_LOOKS: Readonly<Record<string, BadgeLook>> = {
  "health healthy": HEALTH_LOOKS.healthy,
  "health degraded": HEALTH_LOOKS.degraded,
  "health down": HEALTH_LOOKS.down,
  "health unknown": HEALTH_LOOKS.unknown,
  "severity P1": SEVERITY_LOOKS.P1,
  "severity P2": SEVERITY_LOOKS.P2,
  "severity P3": SEVERITY_LOOKS.P3,
  "severity P4": SEVERITY_LOOKS.P4,
  "good scale 1": GOOD_SCALE_LOOKS[1],
  "good scale 2": GOOD_SCALE_LOOKS[2],
  "good scale 3": GOOD_SCALE_LOOKS[3],
  "information tint": INFO_LOOKS.tint,
  "information solid": INFO_LOOKS.solid,
  "change tint": CHANGE_LOOKS.tint,
  "change solid": CHANGE_LOOKS.solid,
  absent: ABSENT_LOOK,
  "needs you": NEEDS_YOU_LOOK,
};

/** The values of each typed badge, in display order. */
export const HEALTH_VALUES: readonly Health[] = ["healthy", "degraded", "down", "unknown"];
export const SEVERITY_VALUES: readonly Severity[] = ["P1", "P2", "P3", "P4"];
export const LIFECYCLE_VALUES: readonly Lifecycle[] = ["live", "onboarding", "planned"];

function drawBadge(look: BadgeLook, children: ReactNode) {
  return look.dot === undefined ? (
    <Badge className={look.className} variant={look.variant}>
      {children}
    </Badge>
  ) : (
    <Badge
      appearance="dot"
      className={look.className}
      // Kumo's dot appearance exists for these four variants only; health uses exactly those.
      variant={look.variant as "success" | "warning" | "error" | "neutral"}
    >
      {children}
    </Badge>
  );
}

/**
 * The words that belong to each health. A label may be a more exact word for its own health
 * ("Recovering" for `degraded`) or a word of the product's own; it may not be a word that means
 * another health, because the word and the colour would then disagree.
 */
const HEALTH_WORDS: Readonly<Record<Health, readonly string[]>> = {
  healthy: ["healthy", "up", "ok", "okay", "good", "operational", "online", "passing", "answering"],
  degraded: ["degraded", "slow", "recovering", "partial", "at risk", "warning", "impaired"],
  down: ["down", "failed", "failing", "offline", "unreachable", "critical", "outage", "broken"],
  unknown: ["unknown", "no data", "not checked", "stale", "unmonitored"],
};

/**
 * The word a health badge shows: the label when it does not contradict the health, else the
 * health's own word. `healthWord("down", "Healthy")` is "Down".
 */
export function healthWord(health: Health, label?: string): string {
  const own = HEALTH_LOOKS[health].word;
  const asked = label?.trim() ?? "";
  if (asked === "") return own;
  const word = asked.toLowerCase();
  const contradicts = HEALTH_VALUES.some(
    (other) => other !== health && HEALTH_WORDS[other].includes(word),
  );
  return contradicts ? own : asked;
}

/** Props for {@link HealthBadge}. */
export interface HealthBadgeProps {
  readonly health: Health;
  /**
   * The word, when the product has a more exact one for the same condition ("Recovering" is still
   * `degraded`). Default: Healthy, Degraded, Down, Unknown. The colour always follows `health`,
   * and a label that means another health ("Healthy" on `down`) is dropped for the health's own
   * word.
   */
  readonly label?: string;
}

/**
 * Health as a badge: a tinted pill with a solid dot and a word, strictly green, yellow or red.
 * No other colour stands for health, and these three stand for nothing else.
 */
export function HealthBadge({ health, label }: HealthBadgeProps) {
  const look = HEALTH_LOOKS[health];
  return drawBadge(look, healthWord(health, label));
}

/** Props for {@link SeverityBadge}. */
export interface SeverityBadgeProps {
  readonly severity: Severity;
}

/**
 * Incident severity. Every step is bad, so the scale starts at the danger red: P1 red with white
 * text, P2 orange and P3 yellow with dark text, P4 an outline. The text carries the meaning.
 */
export function SeverityBadge({ severity }: SeverityBadgeProps) {
  return drawBadge(SEVERITY_LOOKS[severity], severity);
}

/** Props for {@link GoodScaleBadge}. */
export interface GoodScaleBadgeProps {
  /** 1 is the best step and the full green; 2 and 3 fade. */
  readonly step: GoodScaleStep;
  /** The step's word: "Proven", "Passing", "New". */
  readonly children: ReactNode;
}

/** A step of a scale where every step is good: it starts at green and fades, never yellow or red. */
export function GoodScaleBadge({ children, step }: GoodScaleBadgeProps) {
  return drawBadge(GOOD_SCALE_LOOKS[step], children);
}

/** Props for {@link LifecycleBadge}. */
export interface LifecycleBadgeProps {
  readonly stage: Lifecycle;
}

/**
 * Lifecycle is information, not health, so it is blue: Live solid, Onboarding tinted. Planned is a
 * state of absence and takes the outline. A thing can be live and down; the two badges sit side by
 * side.
 */
export function LifecycleBadge({ stage }: LifecycleBadgeProps) {
  const look = LIFECYCLE_LOOKS[stage];
  return drawBadge(look, look.word);
}

const COUNT_FORMAT = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 0 });

/** Props for {@link InfoBadge}. */
export interface InfoBadgeProps {
  /** True for the one that is current or in use: it is solid. Default false, the tint. */
  readonly current?: boolean;
  /** The fact in words, sentence case: a stage, a state that is neither health nor change. */
  readonly children: ReactNode;
}

/**
 * A piece of information the reader came for, in blue: a tint for what is, solid for the one that
 * is current or in use. Never grey, an outline or solid ink.
 */
export function InfoBadge({ children, current = false }: InfoBadgeProps) {
  return drawBadge(INFO_LOOKS[current ? "solid" : "tint"], children);
}

/** Props for {@link CountBadge}. */
export interface CountBadgeProps {
  readonly count: number;
  /** True for the count that is current or leads: it is solid. Default false, the tint. */
  readonly current?: boolean;
  /** What is counted, when it is not in view beside the badge: "32 live". */
  readonly label?: string;
}

/** A count or a callout number as a blue pill, in tabular figures. */
export function CountBadge({ count, current = false, label }: CountBadgeProps) {
  const look = INFO_LOOKS[current ? "solid" : "tint"];
  const text = COUNT_FORMAT.format(count);
  return drawBadge(
    { ...look, className: `${look.className} tabular-nums` },
    label === undefined ? text : `${text} ${label}`,
  );
}

/** Props for {@link KindBadge}. */
export interface KindBadgeProps {
  /** The kind in words, sentence case: "Pull request", not "PR". */
  readonly children: ReactNode;
}

/** A kind or a tag, in words, as a blue tint. */
export function KindBadge({ children }: KindBadgeProps) {
  return drawBadge(INFO_LOOKS.tint, children);
}

/** Where a version stands: one of several, the one in use, or one on trial. */
export type VersionState = "available" | "in-use" | "trial";

/** Props for {@link VersionBadge}. */
export interface VersionBadgeProps {
  /** The version, written with its "v": `4` and `"v4"` both read "v4". */
  readonly version: number | string;
  /** Default `available`. */
  readonly state?: VersionState;
}

function versionText(version: number | string): string {
  const text = String(version).trim();
  return /^v/i.test(text) ? `v${text.slice(1)}` : `v${text}`;
}

/**
 * A version: "v4" in the blue tint; the one in use is solid blue and says so ("v4 in use"); a
 * trial version is violet ("v5 trial").
 */
export function VersionBadge({ state = "available", version }: VersionBadgeProps) {
  const text = versionText(version);
  if (state === "in-use") return drawBadge(INFO_LOOKS.solid, `${text} in use`);
  if (state === "trial") return drawBadge(CHANGE_LOOKS.tint, `${text} trial`);
  return drawBadge(INFO_LOOKS.tint, text);
}

/** Props for {@link VersionChange}. */
export interface VersionChangeProps {
  readonly from: number | string;
  readonly to: number | string;
}

/**
 * Two versions compared: a pair with an arrow, so the direction reads without colour. The one
 * moved from is information; the one moved to is a change.
 */
export function VersionChange({ from, to }: VersionChangeProps) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-ink-muted">
      {drawBadge(INFO_LOOKS.tint, versionText(from))}
      <span aria-hidden={true}>→</span>
      <span className="sr-only">to</span>
      {drawBadge(CHANGE_LOOKS.tint, versionText(to))}
    </span>
  );
}

/** Props for {@link ChangeBadge}. */
export interface ChangeBadgeProps {
  /** True for what is new: it is solid. Default false, the tint (edited, on trial, a count of changes). */
  readonly fresh?: boolean;
  /** The change in words: "New", "3 changes", "+41 words", "On trial". */
  readonly children: ReactNode;
}

/**
 * A change, in violet: new, edited, on trial, not yet kept. Never green or red, which mean
 * health.
 */
export function ChangeBadge({ children, fresh = false }: ChangeBadgeProps) {
  return drawBadge(CHANGE_LOOKS[fresh ? "solid" : "tint"], children);
}

/** Props for {@link AbsentBadge}. */
export interface AbsentBadgeProps {
  /** The absence in words: "Not started", "None yet". */
  readonly children: ReactNode;
}

/**
 * A state of absence that should recede: an outline in muted text. This is the only use of the
 * outline besides P4 and Planned; it is never put on information the reader came for.
 */
export function AbsentBadge({ children }: AbsentBadgeProps) {
  return drawBadge(ABSENT_LOOK, children);
}

/** Props for {@link NeedsYouBadge}. */
export interface NeedsYouBadgeProps {
  /** How many things wait on the person. With a count the badge shows the number alone. */
  readonly count?: number;
}

/**
 * "Needs you": the one badge in the theme red, and the view's one red when it shows. With a count
 * it is the number alone (the dock's rail), read out as "N need you".
 */
export function NeedsYouBadge({ count }: NeedsYouBadgeProps) {
  if (count === undefined) return drawBadge(NEEDS_YOU_LOOK, "Needs you");
  const text = COUNT_FORMAT.format(count);
  return drawBadge(
    NEEDS_YOU_LOOK,
    <>
      <span aria-hidden={true}>{text}</span>
      <span className="sr-only">{count === 1 ? "1 needs you" : `${text} need you`}</span>
    </>,
  );
}
