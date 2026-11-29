---
"@open-cr-agent/core": patch
"@open-cr-agent/cli": minor
---

### Added

- `ocra ship` (beta) takes the current branch to ready to merge. It reviews the branch's commits since the trunk, fixes the critical findings and warnings it can, commits the fixes and pushes the branch (each after 3 seconds in which Esc cancels, or at once with `--yes`), and opens a draft pull or merge request. Then it watches it: each new head with failed checks or conflicts gets one round of `ocra mend`, pushed as one commit. The watch ends when the change request merges or closes, after 7 days, on `ocra ship stop`, or at the loop's caps. `ocra ship <n>` watches a change request already open. ocra never approves, merges or force-pushes.
