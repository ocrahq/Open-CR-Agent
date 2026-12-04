---
"@open-cr-agent/core": minor
"@open-cr-agent/cli": minor
"@open-cr-agent/cloud-contract": minor
"@open-cr-agent/vcs-platform": minor
---

### Added

- `analyzers.semgrep` in `.ocra/config.json`: a review runs Semgrep on the files it reviews, with rules that ship with the CLI, and shows the reviewers the results as evidence. Semgrep must be installed; it reads nothing from the repository but the files' text and reaches no network.
- `ReviewOptions.analyzers` and the `ChangeAnalyzer` contract, for an analyzer a review runs itself.
- A pull or merge request's summary lists, under Coverage and cost, each analyzer whose results the reviewers were given.
