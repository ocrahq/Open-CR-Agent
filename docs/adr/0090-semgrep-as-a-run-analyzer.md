# ADR-0090: Semgrep as an analyzer the review runs itself

- Status: accepted
- Date: 2026-12-04

## Context

ADR-0042 shows the reviewers an analyzer's SARIF results as evidence, but someone else has to run the analyzer: a CI job before `ocra review`. A review that ocra Cloud hosts has no such job. Its runner clones the default branch and starts the CLI, so a hosted review never had analyzer evidence, and a local review had it only for those who wired a tool in.

Running an analyzer inside a review meets the rules a review already lives by: the reviewed tree is hostile, nothing it supplies may configure or run anything, and a review reaches no network but its model's. An analyzer is a second parser of that tree, written by someone else, with its own configuration files, its own ignore comments and, in Semgrep's case, a rule registry, a version check and usage metrics it reaches over the network by default.

Semgrep's public rule registry cannot be shipped: its licence allows the rules for internal use only and forbids offering them in a product or a service.

## Decision

1. **A port in core, `ChangeAnalyzer`** (`ReviewOptions.analyzers`): `analyze(files, signal)` is given the reviewed files as path and text and answers a SARIF log. The plan stage calls it after bundling (`core/src/sarif/analyze.ts`) and adds the log to ADR-0042's evidence, so selection, the prompt, the report's `analyzerEvidence` and `--without analyzer` are that ADR's, unchanged. Results never become findings by themselves.
2. **The files come through the review's access policy.** Core reads each file in a bundle at the head with `ReviewContext.readFile`, so a secret path, a deleted or a binary file never reaches an analyzer, and an incremental review analyzes only what it reviews. At most 500 files, 1 MB each and 50 MB together; what is left out is counted in a warning.
3. **Semgrep is the first, in the CLI** (`cli/src/analyzers/semgrep.ts`), off unless `analyzers.semgrep` is `true` in the configuration. It writes the files into a new temporary directory and scans that, never the checkout, so the reviewed tree gives Semgrep nothing but source text: no `.semgrepignore` (a changed one is not written), no `nosemgrep` comment (`--disable-nosem`), no rule, no git metadata. The directory is removed on every exit path.
4. **The rules are ocra's own and ship with the CLI** (`packages/cli/analyzers/semgrep/`), so they are pinned by the CLI's version and need no download. They cover what a pattern can say precisely: commands, evaluated code, SQL and HTML built from a value that is not a literal, switched-off certificate checks, unsafe deserialization, weak hashes, for JavaScript and TypeScript, Python, Go and Java. A rule joins the pack with a sample of what it reports and of the safe spelling beside it, run against the real Semgrep in CI's `analyzers` job. The configuration cannot name other rules: a path from the reviewed tree would be code the tree supplies.
5. **Nothing for Semgrep to reach.** It is started with `--metrics=off`, `--disable-version-check` and `--oss-only`, an environment of `PATH`, a home in the temporary directory and nothing else of the machine (no proxy, token or key), a timeout per rule and file and one for the run, and the run's abort signal. `semgrep scan --validate`, which fetches lint rules, is not used.
6. **The binary is the machine's**, found on `PATH`: ocra does not download it. Its version is in the log and so in the report. A machine without it, a failed or timed-out scan, or a log that is not SARIF costs a warning in the report; the review runs without the evidence.
7. **The setting may come from any configuration file**, the reviewed repository's own included: it chooses between running rules ocra ships and not running them, and names nothing to load. `--plan` runs no analyzer.

## Consequences

- A hosted review, the Action and a local review get the same analyzer evidence from one switch; ocra Cloud turns it on per repository and installs Semgrep on its runners and in its image.
- A second parser now reads the pull request's files on the review's machine. It gets no secret and no network setting, and is bounded in time and input, but a flaw in it is a flaw in the review's machine: the reason it is off by default.
- The rule pack is small and ours to keep right; each rule is a lead a reviewer confirms, so a miss costs nothing a review without it would have had. Other rule sets wait for a way to name one that the reviewed tree cannot reach.
- Prompts change only when the switch is on, so the per-source ablation (with and without) needs nothing else. A scan adds a few seconds per review and no model cost by itself.
- Semgrep prefixes rule ids with the path of the rule's file; the CLI removes it so reports name `ocra.<language>.<rule>` on every machine.
