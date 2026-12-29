---
"@open-cr-agent/vcs-gitlab": patch
---

### Fixed

- GitLab `stack submit` and `stack sync` now look beyond the first page of merge requests for a branch. An open request takes precedence over a merged one, even when forks fill the first page.
