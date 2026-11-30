# The secretcity theme

The kit's own theme and the default (`service.yaml` `brand.theme: secretcity`, or no `brand.theme`). Black, white and one red on the interface, a fixed palette on data, and green, yellow and red for health.

| File          | What it is                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------- |
| `tokens.json` | The token source. `vp run tokens:generate` writes `packages/ui/src/tokens.css` and the rest |
| `README.md`   | This file                                                                                   |

It has no `theme.css` (the kit's Kumo mapping is all it needs), no `brand.mjs` (the default letter tile is its tile) and no `marks/`.

## Design rules

The rules in [`docs/design-system.md`](../../../../docs/design-system.md#principles) are this theme's rules, unamended.

## Marks

The secretcity.dev name, wordmark and `s.` mark are not in this folder and are not licensed with the code: see [`NOTICE.md`](../../../../NOTICE.md). Tiles generated from this theme with your own letter and `brand.family` are yours.
