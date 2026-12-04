# CI

How fast CI must be, and what it may never trade for speed. The same rules hold in ocra-cloud and ocra-site.

## Targets

A pull request gets its result in under 1 minute at the median and under 2 minutes at p95, measured from the run's creation to its last job.

| Stage | Budget |
|---|---|
| Waiting for a runner | 5 s |
| Setup (checkout, Node, dependencies) | 15 s |
| Slowest job | 35 s |
| A test file | 20 s (split it beyond) |

## Rules that outrank speed

- **The full suite runs before anything reaches `main`.** A pull request may run less only once a merge queue runs everything; until then every pull request runs every check.
- **Never hide a failure.** Investigate retries and timeout increases. A check that needs a retry has a bug: find it.
- **Never check less.** Lint rules and required checks only stay or grow.

## Interpreting the budget check

Read the [job ceilings](../.github/ci-budgets.json) alongside the [budget implementation](../scripts/ci-budget.mjs). The ceilings began just above the p99 of 150 runs. Lower a ceiling when a measured improvement holds. Explain a proposed increase with runner timings in the pull request.

## Changing CI

- One small pull request per change, with before and after numbers from real runs.
- Before switching a tool, run the old and the new side by side and list anything the new one misses.
- Anything that needs an account, a secret or a bigger bill goes to the maintainer first, with its monthly cost.
