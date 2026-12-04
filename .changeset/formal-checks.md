---
"@open-cr-agent/core": minor
"@open-cr-agent/cli": minor
"@open-cr-agent/cloud-contract": minor
"@open-cr-agent/vcs-platform": minor
---

### Added

- Formal checks (`formalChecks: true`, `--formal-checks`, off by default): for at most 5 findings a run whose claim turns on an order of events or on one input, a model writes a small specification and Z3 searches it for a counterexample, as changed and as fixed. A result is shown only when the two differ, and is evidence that never changes a finding, the verdict or the exit code (ADR-0091).
- With Java on `PATH` and `OCRA_TLA2TOOLS_JAR` set to the TLA+ tools' jar, a claim about an order of events is checked with TLC instead.
- A finding's `checks` and the run's `formalChecks` in the JSON report, `properties.checks` in SARIF, a folded section under the finding's comment on GitHub and GitLab, and `checks` in the ocra Cloud upload and trace.
- `review()` takes `stages.formalChecks` and a `formalChecker`.

### Changed

- `z3-solver` is a new optional dependency of the CLI (about 39 MB), so a default install is about 215 MB; `--omit=optional` still installs 11 MB.
