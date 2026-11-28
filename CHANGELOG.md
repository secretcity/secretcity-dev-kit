# Changelog

Releases are Git tags (`copier copy --vcs-ref <tag>`). The baseline contract these releases implement is [`docs/baseline.md`](docs/baseline.md).

## 1.0.0 (2026-11-28)

The first public release of the secretcity dev kit: a baseline for web apps on Cloudflare Workers that anyone can clone and deploy to their own Cloudflare account with one guided command, `vp run deploy` ([first deploy](docs/first-deploy.md)).

### What it includes

- **A demo app** in React with Cloudflare's Kumo components and the secretcity.dev design system ([design system](docs/design-system.md)), with pattern pages for tables, forms, charts and flows.
- **Sign-in by one-time PIN.** Cloudflare Access emails a code to an address listed in `service.yaml` `access`; the Worker verifies the Access token and gives each person the `admin` or `member` role from the same lists ([sign-in and roles](docs/baseline.md#sign-in-and-roles)). `vp run deploy` finds the account's One-time PIN login method, or turns it on after a typed yes, and the Access application allows only it. Other login methods on the account are never used, changed or removed. Identity-provider group lists are an optional extra for providers that send groups.
- **A user directory** in D1 with read-only admin pages, and an optional assistant panel with an admin on/off switch ([assistant panel](docs/assistant.md)).
- **One-command deploy.** `vp run deploy` shows every change as a plan and waits for a typed `yes`; it creates the databases, the state-export bucket and the Access application, uploads the Worker and prints its workers.dev address. A custom domain is one `service.yaml` setting. Credentials come from an ignored `.env` file or the environment.
- **Alchemy state in your account**, exported to a private R2 bucket before every deploy ([state](docs/state.md)).
- **Checks.** `vp run ready` formats, lints, type-checks and tests the repository and runs `baseline-check`, which reports each baseline rule by id with the file, line and fix ([baseline](docs/baseline.md)).
- **Agent skills** for common jobs (a new app, a page, a resource, shipping a change), indexed in [`AGENTS.md`](AGENTS.md).
- **Docs** for [troubleshooting, costs and upgrades](docs/troubleshooting.md) and [how changes are made](docs/how-we-work.md).

### Upgrading a copy made before 1.0

Earlier releases were not public. If you hold a copy made from one, take 1.0 with `copier update --vcs-ref <1.0.0 tag>` on a clean branch. `copier update` deletes `9001_baseline_app_user_profiles.sql` and `9002_baseline_module_policy.sql`, which 1.0 retires; if your database applied them, restore them before deploying, because Alchemy refuses a deploy when an applied migration is missing: `git checkout HEAD -- migrations/9001_baseline_app_user_profiles.sql migrations/9002_baseline_module_policy.sql`. baseline-check accepts them with their released bytes.
