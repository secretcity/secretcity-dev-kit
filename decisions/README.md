# Decisions

Architecture decisions the kit has accepted, one file each. A decision is recorded after it is made; to change one, add a new file that supersedes it.

| Number                                         | Decision                                                                                                                                                                     | Status             | Date       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------- |
| [0001](0001-alchemy-app-resource-lifecycle.md) | Per-app Alchemy stacks and shared account state for supporting resources; Workers Builds owns Worker code                                                                    | Superseded by 0003 | 2026-10-03 |
| [0002](0002-routing-bootstrap-and-upgrades.md) | TanStack Router for routing, a Vite+ generator for monorepo apps, Copier for standalone apps (baseline 0.5.0)                                                                | Accepted           | 2026-11-08 |
| [0003](0003-alchemy-owns-the-app.md)           | The Alchemy stack owns the whole app, Worker included; production applies by plan code; Previews in a separate account, where CI may deploy and destroy only `pr-<n>` stages | Accepted           | 2026-12-03 |
| [0004](0004-apps-stay-upgradable.md)           | Apps stay upgradable unless the person detaches                                                                                                                              | Accepted           | 2026-12-03 |

## Decided elsewhere

One decision that shaped the kit is not recorded as a file here: the design standard of 13 November 2026 is in [`docs/design-system.md`](../docs/design-system.md) under "Decisions".
