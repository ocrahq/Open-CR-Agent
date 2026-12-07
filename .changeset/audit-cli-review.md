---
"@open-cr-agent/cli": patch
"@open-cr-agent/runtime-opencode": patch
---

### Fixed

- Keep Cloud review and graph repository identities stable when Git rewrites origin for transport.
- Make `ocra serve` close completed event streams, preserve other instances' discovery files and report occupied ports cleanly.
- Keep OpenCode requests cancellable after the transport's temporary request is garbage collected.
