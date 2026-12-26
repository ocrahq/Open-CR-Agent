# ADR-0091: Explain unchanged tests in a local review plan

Status: accepted for opt-in preview

## Decision

An author can inspect at most three unchanged tests with `ocra review --plan --test-evidence`. The CLI attaches the suggestions after planning, outside the prompt, task list, prices and verdict. The existing plan schema gains one optional field. Neither a missing suggestion nor a hit establishes test coverage.

The local adapter reads only regular JS/TS files at the plan's base object id. It filters paths before asking Git for literal matches. A new invocation has no shared index. Changes in a branch cannot create votes, import edges or tests for their own prediction. Both names of a renamed file are withheld from suggestions. A deletion ends that path's votes. A shallow checkout can supply less history.

Core ranks three kinds of evidence independently.

- A one-step import counts twice as much as a two-step import. Add weights across paths, then prefer a smaller dependency set. Show one short route. The matcher sees literal relative imports and re-exports, can miss aliases and can match text inside comments.
- Over at most 100 first-parent commits, count file pairs touched together in changes of at most 30 paths. The offline replay and local plan share the deletion and vote logic. The offline PR dataset can group commits and run over longer histories.
- Recognize two directory hints, a relative recursive extension glob and a root folder joined in a file using readdirSync. Patterns are data. Never evaluate arbitrary expressions or compile a repository's glob.

Each list contributes its first remaining test in that order. Fill spare places in the same order, merging reasons for the same path. Use path order to break ties. Abstain when no signal matches. This diversity trades some import-only hits for history and rule candidates. Keep the lists separate for ablations.

## Limits and validation

Skip changes over 30 files. Bound the Git scan to five seconds of wall time across calls, 8 MiB of output, 3,000 code files and 32 MiB of eligible blobs. Ignore individual output rows over 4,096 characters. A failed scan returns an explicit unavailable state and leaves the normal plan usable. Nothing here starts a test, a model, or a background indexer.

Evaluate predictions before observing outcomes. Separate a test the author edited, a failure annotation on an unchanged test and an independently reproduced assertion. Split future samples by time and repository. Compare equal suggestion budgets, report paired gains and losses, and keep this feature out of model inputs until those samples establish incremental value.

## Adaptive allocation and expiry

Keep one import lead first. Give history a chance to cover another changed source, preferring fresher corroboration on ties. Expire each file pair independently after 100 first-parent commits or a deletion, including type changes. Show the most recent supporting commit's distance. There is no shared cache between bases or repositories.

A literal recursive directory scan paired with a recognized line-count guard reserves a place only when the estimated size reaches 90% of the declared limit. Use the base line count and net diff, including large additions. The threshold is a heuristic. A low-pressure rule can still accompany independent import or history evidence. Unknown limits retain the original treatment. Missing or capped data cannot establish safety. Do not infer a violation from the estimate.
