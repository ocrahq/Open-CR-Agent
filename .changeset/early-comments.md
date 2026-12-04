---
"@open-cr-agent/cli": minor
---

### Added

- `ocra review --publish` comments on a critical finding the verifier confirmed before the review ends, and not again at its end; not with `fixes` on or `maxInlineComments` set ([ADR-0089](https://github.com/ocrahq/Open-CR-Agent/blob/main/docs/adr/0089-early-comments.md)).
- `VcsAdapter.publishEarly` (optional): an adapter that implements it is handed such findings while the run goes on.
