---
"@open-cr-agent/core": patch
---

### Fixed

- A model answer with bracketed prose before its JSON (such as `[1]`) no longer fails to parse, so a fix's check is no longer reported as unchecked for it.
