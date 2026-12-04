/**
 * What the kit tells an agent and the person working with it: the rules that never change, the
 * skills, the starter prompts and what the platform does not do. Home draws these lists, and the
 * agent-docs generator (`tooling/kit/generate-agent-docs.mjs`) writes them into `/index.md` and
 * `/llms.txt`, so they have one owner.
 *
 * Plain data only: no React and no icons, so Node can import this file directly. A test holds
 * `SKILLS` equal to the table in `AGENTS.md`.
 */

/** What the kit is, in one sentence. */
export const KIT_SUMMARY =
  "A baseline for web apps on Cloudflare Workers, written for coding agents and the people who work with them.";

/** The stack, in one line. */
export const KIT_STACK =
  "React and Kumo, Cloudflare Access sign-in checked by the Worker, a D1 user directory and Alchemy for supporting resources.";

/**
 * One step of the path every change takes. `actor` says who acts; `word` says what the step is, in
 * the words Home draws beside its dot: an agent's step is green, the person's step is grey and waits.
 */
export interface DeliveryStep {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly actor: "Agent" | "Person";
  readonly word: string;
}

export const DELIVERY_STEPS: readonly DeliveryStep[] = [
  {
    id: "skill",
    name: "Skill",
    role: "Load the one that fits",
    actor: "Agent",
    word: "An agent runs it",
  },
  {
    id: "ready",
    name: "vp run ready",
    role: "Checks, tests, baseline rules",
    actor: "Agent",
    word: "An agent runs it",
  },
  {
    id: "pull-request",
    name: "Pull request",
    role: "One change, one branch",
    actor: "Agent",
    word: "An agent runs it",
  },
  {
    id: "preview",
    name: "Verified Preview",
    role: "Proved by preview-verify",
    actor: "Agent",
    word: "An agent runs it",
  },
  {
    id: "deploy",
    name: "A person deploys",
    role: "Runs vp run deploy, types yes",
    actor: "Person",
    word: "Waits for a person",
  },
];

/** One baseline rule that checks part of a kit rule, and what it really enforces. */
export interface RuleCheck {
  readonly id: string;
  /** What the check enforces, no more. */
  readonly enforces: string;
}

/** One of the rules in `AGENTS.md` "Rules that never change". */
export interface KitRule {
  readonly id: string;
  /** The rule, one line, in the words of `AGENTS.md`. */
  readonly rule: string;
  /** The baseline rules (`docs/baseline.md`, `docs/delivery.md`) that check part of it. */
  readonly checks: readonly RuleCheck[];
  /** What no baseline rule checks, so a person does: "Review: no automatic check for ...". */
  readonly review?: string;
  /** Where it lives in the repository. */
  readonly file: string;
}

/** Where the rules and the baseline rules that check them are defined, for the lead of the table. */
export const RULES_SOURCES =
  "The rules are in AGENTS.md; the baseline rules that check them are defined in docs/baseline.md (BL-1xx to BL-6xx) and docs/delivery.md (BL-7xx). Where no baseline rule checks a rule, or only part of it, the table says so.";

export const KIT_RULES: readonly KitRule[] = [
  {
    id: "verify-the-token",
    rule: "The Worker trusts an identity only after verifying the Access JWT, and fails closed when ACCESS_TEAM_DOMAIN or ACCESS_AUD is empty.",
    checks: [
      {
        id: "BL-501",
        enforces:
          "Every request handler authenticates with authenticateAccessRequest; empty ACCESS_TEAM_DOMAIN or ACCESS_AUD fails closed",
      },
      {
        id: "BL-502",
        enforces: "ACCESS_TEAM_DOMAIN matches service.yaml and has the Access team-domain shape",
      },
    ],
    file: "apps/web/worker/entry.ts",
  },
  {
    id: "no-secrets",
    rule: "No secret goes in the repository, in cloudflare.config.ts or in a VITE_* variable. Values live in the ignored .env and in Worker secrets.",
    checks: [
      {
        id: "BL-705",
        enforces: "That .env, .alchemy/, .dev.vars and .cloudflare/ are gitignored",
      },
    ],
    review:
      "Review: no automatic check that a secret is absent from files, cloudflare.config.ts or VITE_* variables.",
    file: "skills/manage-state-and-config/SKILL.md",
  },
  {
    id: "same-origin-csp",
    rule: "The Content Security Policy allows only same-origin scripts, styles and fonts. Add a third-party origin only when the person asks for that integration.",
    checks: [
      {
        id: "BL-505",
        enforces:
          "_headers serves the baseline policy: same-origin scripts, styles, fonts and images, and framing limited to one origin",
      },
    ],
    review: "Review: whether the person asked for a third-party origin.",
    file: "apps/web/public/_headers",
  },
  {
    id: "a-person-deploys",
    rule: "A person deploys. You run vp run ready and vp run infra:plan; they run vp run deploy and type yes. You never merge, deploy or run anything against their Cloudflare account.",
    checks: [
      { id: "BL-504", enforces: "The infra:plan and infra:deploy scripts exist" },
      { id: "BL-703", enforces: "The delivery scripts exist and run cf, deploy included" },
    ],
    review: "Review: no automatic check that an agent never deploys or merges.",
    file: "skills/deploy/SKILL.md",
  },
  {
    id: "pull-request-and-preview",
    rule: "Every change goes through a pull request and a verified Preview.",
    checks: [
      { id: "BL-703", enforces: "The preview:deploy and preview:verify scripts exist" },
      {
        id: "BL-706",
        enforces:
          "The Workers Builds trigger is declared; a manual check in this kit, which has no builds file",
      },
    ],
    review: "Review: no automatic check that a change went through a pull request.",
    file: "skills/ship-change/SKILL.md",
  },
];

/** One skill: its folder name under `skills/` and the "Load it to" text of the `AGENTS.md` table. */
export interface KitSkill {
  readonly name: string;
  readonly loadTo: string;
}

/** Equal to the skills table in `AGENTS.md`, in its order; a test holds them together. */
export const SKILLS: readonly KitSkill[] = [
  { name: "new-app", loadTo: "Start a web app from the kit" },
  { name: "new-service", loadTo: "Start a headless Worker" },
  { name: "add-page", loadTo: "Add a screen, form, table or chart" },
  { name: "use-pattern-pages", loadTo: "Draw any screen: copy a pattern page" },
  { name: "ui-guidelines", loadTo: "Colour, badges, icons, names, voice" },
  { name: "kumo-packaging", loadTo: "Kumo looks off-brand, or upgrade Kumo" },
  { name: "design-system-theme", loadTo: "Tokens, app name, tile, rebrand" },
  { name: "assistant-panel", loadTo: "Connect an assistant to the panel" },
  { name: "add-resource", loadTo: "Add a D1 table, R2, KV or Queue" },
  { name: "manage-state-and-config", loadTo: "State, stages, migrations, secrets" },
  { name: "deploy", loadTo: "Hand a deploy to the person" },
  { name: "ship-change", loadTo: "Pull request and verified Preview" },
  { name: "verify-preview", loadTo: "Prove a Preview works" },
  { name: "align-app", loadTo: "Bring a running app onto a release" },
  { name: "release-baseline", loadTo: "Maintainer, optional: cut a kit release" },
];

/** One starter prompt: text to paste into a coding agent. Placeholders are in angle brackets. */
export interface StarterPrompt {
  readonly id: string;
  readonly title: string;
  /** The skill or skills it loads, in order. */
  readonly skills: readonly string[];
  readonly prompt: string;
}

const CLOSING = "Run `vp run ready` before you hand back. Never deploy or merge.";

export const STARTER_PROMPTS: readonly StarterPrompt[] = [
  {
    id: "new-app",
    title: "Start a new app",
    skills: ["new-app"],
    prompt: `Start a web app called <app name> from the secretcity dev kit: <one line on what it is for>. Load the new-app skill and follow it. ${CLOSING}`,
  },
  {
    id: "new-service",
    title: "Start a headless Worker",
    skills: ["new-service"],
    prompt: `Start a headless Worker called <service name> that <what it does>. Load the new-service skill and follow it. ${CLOSING}`,
  },
  {
    id: "add-page",
    title: "Add a page",
    skills: ["add-page", "use-pattern-pages"],
    prompt: `Add a page at <path> that answers <the question it answers>. Load the add-page skill, then use-pattern-pages to copy the nearest pattern page. ${CLOSING}`,
  },
  {
    id: "add-resource",
    title: "Add a resource",
    skills: ["add-resource"],
    prompt: `Add <a D1 table, R2 bucket, KV namespace or Queue> for <what it stores>. Load the add-resource skill and follow it. Run \`vp run infra:plan\` and show me the plan. ${CLOSING}`,
  },
  {
    id: "ship-change",
    title: "Ship a change",
    skills: ["ship-change"],
    prompt: `Ship the change on this branch. Load the ship-change skill: open the pull request and get a verified Preview. ${CLOSING}`,
  },
  {
    id: "verify-preview",
    title: "Verify a Preview",
    skills: ["verify-preview"],
    prompt: `Verify the Preview at <Preview URL>. Load the verify-preview skill and post its report. ${CLOSING}`,
  },
  {
    id: "align-app",
    title: "Align an app with a release",
    skills: ["align-app"],
    prompt: `Bring <app name> onto kit release <version>. Load the align-app skill and fix the baseline rules in order without touching live-state names. ${CLOSING}`,
  },
  {
    id: "deploy",
    title: "Hand over a deploy",
    skills: ["deploy"],
    prompt: `Prepare the deploy of <app name>. Load the deploy skill, run \`vp run ready\` and \`vp run infra:plan\`, then tell me exactly what to run. I run \`vp run deploy\` myself. Never deploy or merge.`,
  },
  {
    id: "design-system-theme",
    title: "Change the theme",
    skills: ["design-system-theme"],
    prompt: `Change <the colours, the app name or the tile> to <what you want>. Load the design-system-theme skill, edit the source and regenerate. ${CLOSING}`,
  },
];

/** One thing the platform or the kit does not do, stated before building. */
export interface KitConstraint {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export const KIT_CONSTRAINTS: readonly KitConstraint[] = [
  {
    id: "access",
    title: "Behind Access sign-in",
    text: "Every path, the Markdown and llms.txt included, sits behind the app's Access application. An agent outside a browser session reads them only with an Access service token, as preview-verify does. An agent working in the repository reads the same facts from AGENTS.md, docs/ and skills/.",
  },
  {
    id: "no-ssr",
    title: "No server rendering",
    text: "The HTML is a shell and the pages render in the browser, so Cloudflare's Markdown for Agents, which converts HTML at the edge on a paid zone, has nothing to convert. The Markdown is built ahead and served as static files.",
  },
  {
    id: "clipboard",
    title: "Clipboard needs a secure context",
    text: "The clipboard works only over HTTPS or localhost and after a click. Where it is refused, Copy as Markdown says so and Open as Markdown still works. The Markdown buttons fetch from the same origin, so they need no policy change.",
  },
  {
    id: "static-markdown",
    title: "Static files are not role-checked",
    text: "The Markdown files are static assets and the Worker does not check roles for them, as for the JavaScript bundle. Never put anything in them that the bundle may not hold.",
  },
];

/** Said under "For agents" and in `llms.txt`: an address that holds no file answers with the app's page. */
export const UNKNOWN_PATH_NOTE =
  "An address that holds no file answers with the app's HTML page, not an error, so take paths from llms.txt and do not guess them.";

/** The repository files an agent reads first. */
export const READ_FIRST: readonly { readonly file: string; readonly note: string }[] = [
  { file: "AGENTS.md", note: "The rules that never change and the skills table" },
  { file: "docs/baseline.md", note: "The contract every app keeps, rule by rule" },
  { file: "docs/design-system.md", note: "Tokens, components and the pattern pages to copy" },
];

/** The public repository the skills link to. */
export const REPOSITORY_URL = "https://github.com/secretcity/secretcity-dev-kit";
