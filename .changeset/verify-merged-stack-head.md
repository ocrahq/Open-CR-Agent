---
"@open-cr-agent/cli": patch
"@open-cr-agent/vcs-platform": patch
"@open-cr-agent/vcs-github": patch
"@open-cr-agent/vcs-gitlab": patch
---

### Fixed

- `ocra stack sync` keeps a local branch and its child links when its tip cannot be verified against the merged pull or merge request's source commit.
