# ADR-0087: The security reviewer stores its prompt from the second request on

- Status: accepted; amends [ADR-0084](0084-store-quiet-reviewers-from-second-request.md)
- Date: 2026-12-02

## Context

ADR-0084 let a reviewer whose tasks nearly always end at their first answer leave that request's own text unstored, and left security out: one task in eight went on, which looked too close to the break-even of about four in five.

Read per task on the same 60 Sonnet reviews (eval run 46204782742), 42 of the 48 security tasks ended at their first answer (87.5%), on cold and warm repeats alike, and none of the six that went on took more than two steps. At that rate each security task saves about a tenth of its first prompt's new tokens: a quarter of them on the seven tasks in eight that end, less about nine tenths on the one that goes on.

## Decision

The built-in security reviewer sets `firstAnswerUsuallyFinal`.

## Consequences

- About 1% of a cold review's bill. Nothing the model is sent or answers changes, so findings, recall and precision cannot move.
- The flag stays a measured property: a security prompt change that makes its tasks investigate more is measured again.
