# Architecture

ocra spends model calls on judgments such as whether a finding is real. Code owns access to the reviewed revision, the location of evidence and the verdict that reaches CI. The [precision decision](adr/0004-precision-first.md) explains that split.

| Follow a change through the engine | Entry point |
|---|---|
| Select files, assign reviewers and resolve rules | [Review planning](../packages/core/src/pipeline/plan.ts) |
| Execute tasks, verify findings and assemble the report | [Review pipeline](../packages/core/src/pipeline/run.ts) |
| See what a task can read | [Revision-bound context](../packages/core/src/pipeline/context.ts) |
| Trace a blocking exit back to a finding | [Verdict](../packages/core/src/judge/verdict.ts) |
| Inspect the published wire format | [Report schema](schema/report.v1.json) |
| Add a platform or runtime | [VCS port](../packages/core/src/vcs.ts), [runtime contract](../packages/core/src/contracts.ts), [plugin host](../packages/core/src/plugin/host.ts) |
| Check dependency direction | [Core layers](../packages/core/src/layers.test.ts), [workspace boundaries](../scripts/workspace-exports.test.mjs) |

The [decision records](adr/README.md) preserve the alternatives and trade-offs behind these boundaries. The [manual](manual/en/how-it-works.mdx) follows a review from the user's perspective.
