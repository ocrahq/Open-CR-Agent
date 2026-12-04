# ADR-0089: A settled finding is commented on before the run ends

- Status: accepted; amends [ADR-0074](0074-early-findings.md)
- Date: 2026-12-04

## Context

[ADR-0074](0074-early-findings.md) settles a critical finding the verifier confirmed while review tasks still run: the report is certain to carry it as it is. It showed such a finding only to a watcher of the live run and left the pull request alone, because a comment notifies people and cannot be taken back.

The finding is no less certain on the pull request. The author of a change with a confirmed critical problem waits for the whole run, minutes on a large change, to read a comment whose text was decided in the first of them.

Publishing already knows what ocra commented on: the earlier summary's state and ocra's own unedited threads ([ADR-0016](0016-vcs-platform.md)), read once at the start of a run.

## Decision

1. **`ocra review --publish` comments on a settled finding as soon as it is settled,** when the finding is on lines of the diff: the inline comment publishing would post, with the same text and marker. On GitHub each file's settled findings are one `COMMENT` review whose body says the review is still running; on GitLab each is a thread. Nothing else is posted early: no verdict, no summary, no request for changes.
2. **Publishing does not comment on it again.** The adapter remembers what it posted during the run (`VcsAdapter.publishEarly`, `PlatformReview`), publishing waits for the last early comment, and the summary's state records the finding as commented. A run that ends without a summary leaves a thread the next run reads as its own.
3. **Only what the end would post.** A run posts nothing early when its end could post another comment for the finding or none: with `fixes` on, where the comment carries a suggestion the run has yet to propose, and with `maxInlineComments` set, where the findings to post are ranked once all are known.
4. **A failure is a warning.** A comment the platform refuses is posted at the end like any other; an interrupted run posts no more.

## Consequences

- A confirmed critical finding reaches the pull request when the verifier answers, not when the run ends. A change with one or two tasks gains little: its tasks end together.
- A pull request with settled findings gets more than one notification from a review: one for each file that has them, then the summary.
- An early comment is not taken back. A settled finding leaves the report only when the run fails without one, and then the comment stays as what the verifier confirmed; the next review tracks its thread.
- An adapter without `publishEarly` (the local one, an embedder's own) is unchanged.
