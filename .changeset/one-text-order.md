---
"@open-cr-agent/core": minor
"@open-cr-agent/cli": patch
---

### Added

- `clip(text, max)` in `@open-cr-agent/core`: a text cut to at most `max` characters, ellipsis included, never through a surrogate pair.

### Changed

- A report lists the findings of one severity by path in code unit order, as git orders paths (`Makefile` before `docs/`), on every machine. The order used to follow the locale of the process.
- A text cut to a limit (a finding's title, body and evidence, a quoted provider error) now holds the limit with its ellipsis: it used to be one character longer.
