---
"@open-cr-agent/core": minor
"@open-cr-agent/cli": patch
---

### Added

- `squeeze` in `@open-cr-agent/core`: a text with every run of whitespace as one space and none at either end.

### Changed

- A finding's title in the progress lines and a check's or conflict's name in `ocra mend` and `ocra ship` lose leading and trailing whitespace.
