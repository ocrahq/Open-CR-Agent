---
"@open-cr-agent/vcs-local": patch
---

### Fixed

- `ocra review --commit` in a shallow checkout refuses a commit whose parent is beyond the cut-off instead of treating it as a root commit; genuine roots still review against the empty tree.
