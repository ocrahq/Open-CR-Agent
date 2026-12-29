---
"@open-cr-agent/core": minor
"@open-cr-agent/runtime-direct": patch
---

### Fixed

- The `direct` runtime no longer counts a malformed `task_done` or one sent alongside a rejected finding as a completed review.

### Added

- Runtimes can set `AttemptOutcome.rejectedDone` to retain rejected `task_done` calls in the trace without marking a review complete.
