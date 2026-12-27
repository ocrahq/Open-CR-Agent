---
"@open-cr-agent/cli": patch
---

### Changed

- Stream local test evidence matches and avoid repeating scans that reached a fixed size limit during the same review. Timeouts and unavailable Git objects remain retryable.

### Fixed

- Keep shallow checkout boundaries out of co-edit counts. Respect a Git search line limit even when a whole oversized line arrives in one chunk.
