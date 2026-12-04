# Proposal: the kit app as a kit explainer

Status: proposed on branch `core/kit-explainer-redesign`, built on the same branch. Date: 4 December 2026. Base: tag `v1.3.0`.

## The problem

The kit's sample content is good, but it is duplicated and nested in layers it does not need, and the homepage reads like an example app's marketing page ("Clear, calm data surfaces"), not like what the app is.

**What the UI is for.** The kit app explains the kit, to a coding agent and to the person working with it: what the kit is, the rules it never breaks, how to start, the skills to load, and the pattern pages to copy. Every page answers one of those, or it is a pattern an app copies. Nothing is decoration.

## 1. Inventory

Method: three read-only passes over the tree at `v1.3.0` (routes and pages, docs and skills, the `@secretcity/ui` package and the tools that hold page lists), cross-checked by hand. Line counts are `wc -l`.

### Routes and pages

| Path                                                                             | Page file (lines)                           | Frame | Nav places                                                                                | Purpose                                                                                        | Verdict                                                                                                                      |
| -------------------------------------------------------------------------------- | ------------------------------------------- | ----- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                                              | `landing-page.tsx` (367)                    | site  | top bar, footer                                                                           | Hero globe with sample figures, four design principles, six pattern families, "where to start" | **Rewrite** as the kit explainer                                                                                             |
| `/guides`                                                                        | `guides-pages.tsx` `GuidesPage` (73)        | site  | rail, top bar, footer, landing (twice), guides nav                                        | Hub: three cards with hard-coded counts ("3 sections, 9 pages"), a "Layouts" section           | **Keep**, list generated from the site map; counts derived                                                                   |
| `/guides/data-display`                                                           | `guides-pages.tsx` (95)                     | site  | guides nav, footer, pager                                                                 | Summary first, numbers, states, popovers                                                       | **Keep**                                                                                                                     |
| `/guides/data-display/choosing-a-chart`                                          | `guides-pages.tsx` (122)                    | site  | guides nav, footer, pager                                                                 | Chart choice table, one series, hover, checklist                                               | **Move** to `/guides/charts` (one level)                                                                                     |
| `/colour`                                                                        | `colour-page.tsx` (562)                     | site  | rail, top bar, footer, guides nav, guides card, landing (three times)                     | Theme colours against the information palette                                                  | **Move** to `/guides/colour`; take in the token rows from `/kumo/themes`                                                     |
| `/patterns`                                                                      | `patterns-overview-page.tsx` (294)          | app   | rail, top bar, footer, landing (twice), top-bar action                                    | Overview dashboard                                                                             | **Keep**                                                                                                                     |
| `/patterns/charts`                                                               | `patterns-charts-page.tsx` (315)            | app   | rail, footer, landing                                                                     | One chart per question                                                                         | **Keep**                                                                                                                     |
| `/patterns/status`                                                               | `patterns-status-page.tsx` (203)            | app   | rail, footer, landing                                                                     | Status lines, heat grid, timeline, lifecycle                                                   | **Keep**                                                                                                                     |
| `/patterns/services`                                                             | `patterns-services-page.tsx` (455)          | app   | rail ("Services"), footer ("Tables")                                                      | Sortable, filterable table                                                                     | **Rename** `/patterns/tables`: one name everywhere                                                                           |
| `/patterns/services/service-a`                                                   | `patterns-service-detail-page.tsx` (236)    | app   | rail ("Service A"), footer ("Detail view"), landing, overview, table                      | Detail view                                                                                    | **Move** to `/patterns/detail`: a sibling, as the rail already shows it                                                      |
| `/patterns/flows`                                                                | `patterns-flows-page.tsx` (175)             | app   | rail, footer, landing                                                                     | Map, pipeline, globe                                                                           | **Keep**                                                                                                                     |
| `/components`                                                                    | `components-page.tsx` (286)                 | app   | rail (Reference), footer (Patterns)                                                       | Badges, standard forms, validated form, asset table                                            | **Move** to `/patterns/components`                                                                                           |
| `/shell`                                                                         | `shell-page.tsx` (121)                      | app   | rail                                                                                      | Sidebar, avatars, profile section, callouts, empty state                                       | **Move** to `/patterns/shell`; drop the profile demo that repeats `/profile` and the sidebar demo that repeats the real rail |
| `/kumo` + `/kumo/structure`, `/navigation`, `/components`, `/themes`, `/metrics` | six files (76 + 74 + 108 + 121 + 116 + 172) | app   | rail, Kumo subnav, hub cards (the same five links twice), footer, guides nav, guides card | Kumo showcase and regression check                                                             | **Merge** into one `/kumo` page with one section per former leaf; themes go to `/guides/colour`                              |
| `/profile`                                                                       | `app-profile-page.tsx` (59)                 | app   | user menu                                                                                 | The signed-in person's profile                                                                 | **Keep**                                                                                                                     |
| `/admin`                                                                         | `admin-home-page.tsx` (69)                  | app   | rail                                                                                      | Hub: three cards that repeat the admin subnav                                                  | **Cut** the hub; `/admin` redirects to `/admin/users`; the Worker's `/admin` checks stay                                     |
| `/admin/users`, `/admin/theme`, `/admin/assistant`                               | three pages                                 | app   | admin subnav                                                                              | Directory and roles, theme, assistant switch                                                   | **Keep**                                                                                                                     |

### Duplication found

- **One destination, up to seven links.** Colour is linked from the rail, top bar, footer, guides side nav, a guides card and three places on the landing page. Guides, the overview and Service A have the same spread. Four hand-kept lists in `apps/web/src/lib/navigation.ts` (rail, top bar, footer, guides nav) plus hand-written card lists in `guides-pages.tsx` and `landing-page.tsx` hold them.
- **Hubs that repeat their sub-navigation.** `/kumo` repeats the Kumo subnav item for item as cards; `/admin` repeats the admin subnav.
- **Names drift.** The same page is "Services" in the rail and "Tables" in the footer; "Service A" and "Detail view"; "Status" and "Status lines"; "Graphics & metrics" and "Graphics and metrics"; "Kumo components" and "Kumo". "Components" means three things.
- **Content shown twice.** Token swatches on `/colour` and `/kumo/themes`; the profile section on `/shell` and `/profile`; a sidebar demo on `/shell` and `/kumo/navigation` beside the real rail; the hover rule taught on `/patterns/charts` and twice in the guides; the guides hub's hard-coded counts ("9 pages", "Updated 28 Nov 2026"). `ShareDonut` is defined in the overview page and imported by the charts page.
- **The homepage repeats the patterns.** Its six pattern cards, two stat tiles, status strip and globe are mini copies of pattern pages, with invented figures ("12.9k/s", "9 of 12").

### Needless nesting

- Guides go three levels deep (`/guides` → `/guides/data-display` → `/guides/data-display/choosing-a-chart`) for three pages; the middle level has one child. The hub counts `/colour` and `/kumo` as its pages though neither is under it.
- Kumo is a hub plus five leaves of 74 to 172 lines, each with its own route file.
- `/patterns/services/service-a` nests in the URL only; the rail shows it as a sibling.

### Docs and skills

| File                                                     | Owns                                                   | Finding                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                                              | The rules, the skills table, the generated-files table | The one skills table; keep it as the owner                                                                    |
| `README.md`                                              | Prerequisites, start, taking a release, glossary       | Repeats the deploy sequence and generator commands                                                            |
| `docs/baseline.md`                                       | The contract (BL rules)                                | Lists 9 of the 15 skills (stale); stale key `frame.dockOrigin` in BL-505                                      |
| `docs/architecture.md`                                   | Layout, routing, identity, CSP summary                 | Says `LOCAL_USER_EMAIL` comes from `.dev.vars` (see Task D)                                                   |
| `docs/design-system.md`                                  | The design system                                      | Page inventory table (lines 446 to 463) repeats `use-pattern-pages`; internal port paths and personal remarks |
| `docs/first-deploy.md`, `skills/manage-state-and-config` | Secrets                                                | Give `cf workers secrets bulk --secrets @file`; the CLI takes `--file` or `--body`                            |
| `skills/use-pattern-pages`                               | Route to file table                                    | Owner of the pattern list; changes with the routes                                                            |
| `packages/create-app` template                           | A byte copy of `apps/web`                              | Also copies `deployment.json` as it stands (see Task D)                                                       |
| `packages/preview-verify`                                | The Preview check                                      | Visits only `/` and `/profile` by default; accepts the leftover theme `secretcity-ops`                        |

The full docs audit is Task D, recorded in `docs/proposals/kit-explainer-review.md`.

## 2. Information architecture

One site map, `apps/web/src/lib/site-map.ts`, holds every built page once: path, title, description, section, frame and the order within its section. Each route reads its `staticData.page` from it, and `navigation.ts` derives the rail, the top bar, the footer and the guides side nav from it. A test fails when a route file and the site map disagree.

| Section           | Frame | Pages                                                                                                                               |
| ----------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Start             | site  | `/` Home: the kit explainer                                                                                                         |
| Guides            | site  | `/guides` (generated list), `/guides/data-display`, `/guides/charts`, `/guides/colour`                                              |
| Patterns          | app   | `/patterns` (overview dashboard), `/patterns/charts`, `/patterns/status`, `/patterns/tables`, `/patterns/detail`, `/patterns/flows` |
| Building blocks   | app   | `/patterns/components`, `/patterns/shell`, `/kumo`                                                                                  |
| Account and admin | app   | `/profile`, `/admin/users`, `/admin/theme`, `/admin/assistant`                                                                      |

Kept, merged, cut, and why:

- **Kept as they are:** the six pattern pages' content, the guides' prose, profile, the admin pages. They are what an app copies.
- **Merged:** the five Kumo leaves into `/kumo` (one page, one section each; the regression check in `docs/kumo.md` points at one URL); `/kumo/themes` token rows into `/guides/colour`; the choosing-a-chart guide up one level.
- **Renamed or moved:** `/colour` → `/guides/colour`, `/components` → `/patterns/components`, `/shell` → `/patterns/shell`, `/patterns/services` → `/patterns/tables`, `/patterns/services/service-a` → `/patterns/detail`. One label per page, everywhere.
- **Cut:** the `/admin` and `/kumo` hubs (their subnav or sections already say it), the shell page's copies of the profile and the rail, the guides hub's literal counts and date, the landing page's invented figures. No redirects for the old sample URLs: no app links to them, and the CHANGELOG lists the moves.
- **Top bar:** Home, Guides, Patterns. **Footer:** one column per section, derived. **Rail:** Patterns, Building blocks, Administration.

## 3. The new homepage

`/` in the site frame, left-aligned, read top to bottom. Every section is also in `/index.md`.

1. **What it is.** H1 "secretcity dev kit". One sentence: a baseline for web apps on Cloudflare Workers, written for coding agents and the people who work with them. One line on the stack (React and Kumo, Access sign-in checked by the Worker, D1, Alchemy). Beside it, the existing `StationChain` draws the path every change takes: a skill, `vp run ready`, a pull request, a verified Preview, a person deploys. It carries meaning, not decoration. Two actions: Copy as Markdown, Open as Markdown.
2. **The rules.** The five rules that never change, each with the baseline rule that checks it (`KindBadge` with the BL id) and the file it lives in. Rule-first, one line each.
3. **Start.** The starter prompts (section 5), each with the skill it loads and a copy button.
4. **Skills.** All fifteen skills from one list (`apps/web/src/lib/kit-guide.ts`, held equal to the `AGENTS.md` table by a test): name, what to load it for.
5. **Patterns.** One card per pattern page, each with one small live visual from `@secretcity/ui` drawn from the page's own sample data, the question it answers, and the file to copy. No figure on the homepage is invented: the counts (skills, rules, pages) come from the lists that own them.
6. **What the platform does not do.** The constraints in section 6, stated plainly.
7. **For agents.** Where the Markdown is (`/llms.txt`, `/llms-full.txt`, `<page>.md`) and which repository files to read first (`AGENTS.md`, `docs/baseline.md`, `docs/design-system.md`).

## 4. Visual redesign

The look stays the design system's; the change is in what each page shows and how it is laid out.

- **Use what exists.** `StationChain` (unused until now) for the delivery path; `PlaceMap`, `DottedGlobe` and `PipelineFlow` stay on `/patterns/flows` and the overview only; charts, `StatusLines`, `StatTile`, `AssetTable`, the badges and the standard forms (`Value`, `Time`, `Duration`) are the pattern cards' visuals. No new decoration, gradient, glow, illustration or emoji.
- **Left-aligned, rule-first.** No centred hero. Headings say what the section holds. Tables for lists of facts (rules, skills); cards only for things you open (pattern pages).
- **One visual per idea.** Each pattern card shows one live visual, never a collage. The homepage no longer repeats the overview's figures.
- **No card in a card.** Sections are headings and grids on the page surface; a card is a link target.
- **Badges by meaning.** `KindBadge` names a rule or skill; health badges appear only on sample data; nothing uses theme red except what needs a person.
- **Page actions.** Every guide and pattern page gets the same two quiet buttons in the same place: in the app frame's `headerActions`, and above the H1 in the site frame.

## 5. Optimising for people working with agents

### Agent-readable pages

Researched options and what each needs:

| Option                                                                          | What it needs                                                                                                                                                                                                                            | Fits the kit?                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare **Markdown for Agents** (edge conversion on `Accept: text/markdown`) | A zone on Pro, Business or Enterprise with the converter on (dashboard or `content_converter` zone setting, or a configuration rule); it converts the origin's HTML, up to 6 MiB, and adds `Vary: Accept` and front matter from `<meta>` | **No, not by default.** The kit's pages are a client-rendered app: the HTML is an empty shell, so the edge would convert nothing useful. Its behaviour on Workers custom domains, `workers.dev` and behind Access is not documented. An app that prerenders HTML can turn it on per zone |
| **Prebuilt Markdown** served as static assets (`<page>.md`, `/index.md`)        | Files in `apps/web/public/`; Workers static assets serve them with no Worker code                                                                                                                                                        | **Yes.** Same exposure as the JavaScript bundle, behind the same Access application                                                                                                                                                                                                      |
| **`Accept: text/markdown` negotiation in the Worker**                           | The Worker in front of every page path (`runWorkerFirst`), q-value parsing, `Vary: Accept`                                                                                                                                               | **Option, off.** It would run the Worker and its role check (a D1 read) on every page load. Documented as an app choice                                                                                                                                                                  |
| **`/llms.txt`** (llmstxt.org)                                                   | One Markdown file: H1, a summary blockquote, H2 sections of links                                                                                                                                                                        | **Yes**, generated from the site map and the skills list                                                                                                                                                                                                                                 |
| **`/llms-full.txt`** (community convention, as Cloudflare's docs publish it)    | Every page's Markdown in one file                                                                                                                                                                                                        | **Yes**, generated                                                                                                                                                                                                                                                                       |
| Workers AI `toMarkdown`, Browser Run `/markdown`                                | An AI or Browser binding and an account                                                                                                                                                                                                  | **No**: they convert documents or render pages at request time; the kit has the source                                                                                                                                                                                                   |

Built:

- One Markdown edition per guide and pattern page in `apps/web/public/<path>.md` (`/index.md` for Home), with front matter (title, description, source files, skill). It is written for agents: what the page shows, the file to copy, the components, the rules that apply. A test holds its H2 outline to the page's sections and its paths to files that exist.
- `tooling/kit/generate-agent-docs.mjs` writes `/index.md`, `/llms.txt` and `/llms-full.txt` from the site map, the skills, the starter prompts and the page editions. `vp run agent-docs:generate` writes, `vp run agent-docs:check` fails on drift and runs in `vp run ready`.
- `MarkdownActions` on every guide and pattern page: **Copy as Markdown** (fetches the same-origin `.md` when the page opens and writes it with `navigator.clipboard.writeText` on click, with a visible "Copied" or failure message) and **Open as Markdown** (a plain link to the `.md`).

### Starter prompts

One list, `STARTER_PROMPTS` in `apps/web/src/lib/kit-guide.ts`, shown on Home with copy buttons and written into `/index.md` and `/llms.txt`. Each names the skill it loads:

| Prompt                      | Skill                                |
| --------------------------- | ------------------------------------ |
| Start a new app             | `new-app`                            |
| Start a headless Worker     | `new-service`                        |
| Add a page                  | `add-page`, then `use-pattern-pages` |
| Add a resource              | `add-resource`                       |
| Ship a change               | `ship-change`                        |
| Verify a Preview            | `verify-preview`                     |
| Align an app with a release | `align-app`                          |
| Hand over a deploy          | `deploy`                             |
| Change the theme            | `design-system-theme`                |

Each prompt is short and rule-first: the goal, the skill to load, the check to run (`vp run ready`), and what the agent must not do (deploy, merge).

## 6. Constraints, stated before building

- **Content Security Policy.** Same-origin scripts, styles, fonts and connections only (`apps/web/public/_headers`, BL-505). The Markdown buttons fetch from the same origin and write to the clipboard, which needs no CSP change. No third-party script, font, analytics or "open in a chat" integration is added.
- **Access sign-in.** Every path, the Markdown and `llms.txt` included, sits behind the app's Access application. An agent outside a browser session reads them only with an Access service token (`CF-Access-Client-Id` and `CF-Access-Client-Secret`), as `preview-verify` does. The deployed explainer is not a public site; an agent working in the repository reads the same facts from `AGENTS.md`, `docs/` and `skills/`.
- **What the platform does not do here.** No server rendering: the HTML is a shell and the pages render in the browser. Markdown for Agents needs a paid zone and converts HTML, so it does not apply. The clipboard works only in a secure context (HTTPS or `localhost`) and after a click; where it is refused, the button says so and Open as Markdown still works. The static `.md` files are not role-checked by the Worker, the same as the JavaScript bundle: never put anything in them that the bundle may not hold.
- **Unchanged.** A person deploys; the agent runs `vp run ready` and `vp run infra:plan`. The Worker still verifies the Access JWT and fails closed.

## 7. Build plan

1. Site map, routes and navigation (section 2); update every route string in tests, skills, docs and the create-app template (`vp run create-app:sync-template`).
2. Home, `kit-guide.ts`, `MarkdownActions`, the Markdown editions, the generator and its check.
3. `preview-verify`: the kit app's `preview:verify` script passes the site map's pages (`--pages`), and a test holds the script to the site map.
4. Review swarm (Task C), then the docs audit and rewrite (Task D).
