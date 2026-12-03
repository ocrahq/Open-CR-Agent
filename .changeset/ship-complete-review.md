---
"@open-cr-agent/cli": patch
---

### Fixed

- `ocra ship` stops before fixing, committing, pushing, or opening a change request when its review fails or is incomplete, instead of shipping an unreviewed branch as reviewed.
