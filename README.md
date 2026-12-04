# Token Radar

A token launch radar for protocols that record no token, built for make.fun's `token-radar-01` bounty.

- `main.ts` (Node 22, standard library only) reads `/input/snapshot.json` and writes `board.json`, `data.js`, a copy of `dashboard/` and `screenshots/`, and `dossier.json`.
- `lib/model.ts` values each protocol: TVL x peer ratio (median market cap per dollar of TVL among same-category protocols that have a token) x growth (7-day TVL change) x age (days with no token). It also builds a 7-step farm plan with a cost and a time per step.
- `dashboard/` is a static page (no network): sortable and filterable board, a detail view, the live-token peers, and the method.

Run: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json`

Implied value is this entry's own model, not a prediction that a token will be issued.

License: MIT.
