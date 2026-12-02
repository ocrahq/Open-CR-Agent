---
"@open-cr-agent/core": minor
"@open-cr-agent/cli": minor
---

### Changed

- A critical finding stays critical only when Verify also finds its consequence critical (crash or outage on a real path, data loss, exploitable vulnerability, exposed secret); otherwise it becomes a warning. The judge no longer raises findings to critical (ADR-0088).
