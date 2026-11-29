---
"@open-cr-agent/core": minor
"@open-cr-agent/runtime-direct": patch
---

### Added

- `ReviewerDefinition.firstAnswerUsuallyFinal` and `AgentTaskSpec.firstAnswerUsuallyFinal`: a reviewer whose tasks nearly always end at their first answer.

### Changed

- On the Messages wire, the agents-md and performance reviewers store their prompt for the cache from a task's second request on, not its first (ADR-0084).
