# ADR-0084: Reviewers whose first answer is usually their last store their prompt from the second request on

- Status: accepted
- Date: 2026-11-29

## Context

On the Messages wire every request of a task marks its newest block for the prompt cache, so the next step reads the conversation at a tenth of the input price instead of sending it again. Storing costs a quarter more than sending. A task that ends at its first answer pays that quarter for a prompt nobody reads.

On 60 Sonnet reviews of the smoke tier (2026-11-29, eval run 46204782742), cache writes were 55% of the bill (73% on cold runs), and 128 of 281 tasks ended in one step with only `task_done`. By reviewer: agents-md 24 of 24, performance 18 of 18, security 42 of 48, correctness 23%, docs 22%.

Leaving the first request's own text unmarked saves a quarter of it when the task ends there. When the task goes on, its second request stores that text after the first sent it in full, about nine tenths of it more. It pays off only for a reviewer whose tasks end at their first answer more than about four times in five.

## Decision

A reviewer definition may say `firstAnswerUsuallyFinal`, and the review passes it to the runtime on each of its tasks (`AgentTaskSpec.firstAnswerUsuallyFinal`). On the Messages wire such a task's first request marks the system prompt and the starts it shares with the run's other tasks, as before, but not its newest block. From the second request on, it marks the conversation as every task does.

The built-in agents-md and performance reviewers set it. Security does not: one task in eight goes on, too close to the break-even to gain.

## Consequences

- About 2% of a cold review's bill, from the agents-md and performance tasks' first prompts. Nothing the model is sent or answers changes.
- A shared start is still stored, so the run's other tasks of the reviewer read it.
- The rare task that goes on costs more than before. The flag is a measured property of a reviewer's prompt: when a prompt change makes its tasks investigate more (the accuracy phase revisits performance), the flag is measured again.
- The Chat Completions wire and OpenCode ignore it: their caching is the provider's own.

## Alternatives considered

- **Leaving every task's first request unmarked.** Loses on correctness and docs, whose tasks mostly go on.
- **Not running these reviewers.** Saves more, but changes what a review checks; that is a question for the accuracy phase, with an eval.
