---
"@open-cr-agent/vcs-platform": patch
---

### Fixed

- A GitHub or GitLab 5xx outage on a request safe to repeat is retried for about half a minute (waits of 2, 4, 8 and 16 s) instead of three tries in three seconds, so a short outage no longer fails a finished review at the summary comment's update.
