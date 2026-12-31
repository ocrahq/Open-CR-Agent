---
"@open-cr-agent/runtime-opencode": patch
---

### Fixed

- OpenCode no longer repeats a finished prompt when reading its messages fails.
- OpenCode keeps earlier findings and token usage when it cannot read the session after a continuation or wrap-up.
