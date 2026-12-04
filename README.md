# secretcity-dev-kit

A baseline for web apps on Cloudflare Workers: React with Cloudflare's [Kumo](https://github.com/cloudflare/kumo) components, one design system, sign-in by Cloudflare Access that fails closed, a D1 user directory, and a guided deploy to your own account. Clone it and deploy the demo app, or start your own app from it, by hand or by asking a coding agent. The kit's own app (`apps/web`) explains the kit; run it to read it.

## Start

1. Install [Vite+](https://viteplus.dev/guide/) (`vp`), then clone and install.

   ```sh
   git clone https://github.com/secretcity/secretcity-dev-kit.git
   cd secretcity-dev-kit
   vp install
   ```

2. Look at it locally. `vp run dev` signs you in as `admin@example.test`; Home explains the kit and `/kumo` shows every component.
3. Deploy it to your Cloudflare account, or follow [first deploy](docs/first-deploy.md) for what you need first (an account, Zero Trust, an API token). `vp run deploy` shows a plan and waits for you to type `yes`.

To start your own app from the template instead, use [Copier](https://copier.readthedocs.io). Replace `<tag>` with a release tag (`git ls-remote --tags https://github.com/secretcity/secretcity-dev-kit.git` lists them).

```sh
copier copy --vcs-ref <tag> https://github.com/secretcity/secretcity-dev-kit.git ./chores
cd chores
git init -b main
vp install
vp run kit:init -- --id chores --repository you/chores --name Chores --tile c
vp run ready
```

`vp run ready` runs every check and should pass on the untouched copy. A later kit release arrives with `copier update` ([architecture](docs/architecture.md#taking-kit-updates)).

## Ask an agent

```text
Clone https://github.com/secretcity/secretcity-dev-kit.git, read AGENTS.md, and start a new app
from it called "Chores": a small app my family can use to track chores. Run `vp run ready` before
you hand back, tell me which checks ran, and give me the exact commands for any step that changes
my Cloudflare account. Do not deploy it yourself.
```

[`AGENTS.md`](AGENTS.md) holds the rules and the table of task skills in [`skills/`](skills); each skill ends in a check. Every page of the app also has a Markdown edition, and `/llms.txt` and `/llms-full.txt` list them for agents.

## Docs

Each fact has one owner. Follow the link; nothing else repeats it.

| Doc                                                  | Owns                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md)                             | The rules that never change, the skills, the generated files          |
| [`docs/baseline.md`](docs/baseline.md)               | Every `BL-*` rule, `service.yaml`, who may sign in, versioning        |
| [`docs/first-deploy.md`](docs/first-deploy.md)       | What you need, the token's permissions, the deploy, secrets           |
| [`docs/delivery.md`](docs/delivery.md)               | Previews, promotion, pull requests, migrations, the delivery rules    |
| [`docs/state.md`](docs/state.md)                     | Where Alchemy keeps state, exports, teardown                          |
| [`docs/architecture.md`](docs/architecture.md)       | Layout, routing, identity, data, browser security, taking kit updates |
| [`docs/design-system.md`](docs/design-system.md)     | The look: colour, badges, forms, frames, tokens, themes               |
| [`docs/kumo.md`](docs/kumo.md)                       | How Kumo is themed and which defaults the kit overrides               |
| [`docs/assistant.md`](docs/assistant.md)             | The optional assistant panel                                          |
| [`docs/overlay.md`](docs/overlay.md)                 | A copy of the kit with its own theme and defaults                     |
| [`docs/troubleshooting.md`](docs/troubleshooting.md) | Symptoms and fixes, costs and limits, pinned betas                    |
| [`decisions/`](decisions)                            | Architecture decision records                                         |
| [`CHANGELOG.md`](CHANGELOG.md)                       | Each release and its migration steps                                  |
| [`skills/`](skills)                                  | Task procedures for agents                                            |

The current release is **1.3.0** (tag `v1.3.0`, 2 December 2026). Apps record the minor they conform to in `service.yaml` `baseline.version`.

## Licence

Code is MIT ([`LICENSE`](LICENSE)). The secretcity.dev name and marks are not; [`NOTICE.md`](NOTICE.md) explains what that means for your own app.
