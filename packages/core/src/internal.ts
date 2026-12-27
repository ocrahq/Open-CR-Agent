// "@open-cr-agent/core/internal": what ocra's own packages share beyond the
// public API (index.ts). Not a contract: any release may change or remove
// any of it, and nothing outside this repository should import it.

export { mapWithConcurrency } from "./agent/pool.js";
export { AGENT_ROLES } from "./agent/settings.js";
export { at } from "./at.js";
export { readBoundedFile } from "./bounded-file.js";
export { parseUnifiedDiff } from "./diff/parse.js";
export { markdownLines } from "./docs/markdown.js";
export {
  compareSeverity,
  RISK_TIERS,
  SEVERITIES,
  severityAtLeast,
  severitySchema,
  verificationSchema,
} from "./domain.js";
export { errnoCode, isNotFound } from "./errors.js";
export type { FileEdit } from "./generate/edits.js";
export { shortHash } from "./hash.js";
export { unmatchedPaths } from "./knowledge/paths.js";
export { learningSelector } from "./knowledge/select.js";
export {
  type DraftLearning,
  type LearningDraft,
  type LearningEvidence,
  learningDrafter,
} from "./learn/draft.js";
export {
  MEMORY_PATH,
  memoryEntrySchema,
  parseMemory,
  serializeMemory,
} from "./memory/memory.js";
export { CHECK_LIMITS, logTail } from "./mend/checks.js";
export { applyHunks } from "./mend/patch.js";
export { type MendState, ROUND_STOPS } from "./mend/state.js";
export { answerMention } from "./pipeline/answer.js";
export { reviewContext } from "./pipeline/context.js";
export {
  type FixedFinding,
  fixFinding,
  type StoredFinding,
} from "./pipeline/fix-finding.js";
export { type Generated, generateChanges } from "./pipeline/generate.js";
export {
  MEND_ITEM_OUTCOMES,
  MEND_ITEM_REASONS,
  MEND_LEVELS,
  MEND_OUTCOMES,
  type MendRound,
  mendRound,
} from "./pipeline/mend.js";
export { MAX_TIMER_MS, REVIEW_DEFAULTS } from "./pipeline/options.js";
export {
  PLAN_VERSION,
  planOutputSchema,
  toPlanOutput,
} from "./pipeline/plan-output.js";
export { previewReview, type ReviewPreview } from "./pipeline/preview.js";
export { stableHash } from "./pipeline/provenance.js";
export { reviewWithHooks } from "./pipeline/run.js";
export { newRunId } from "./pipeline/run-id.js";
export {
  type EvidenceInput,
  evidencePath,
  HISTORY_WINDOW,
  testEvidence,
} from "./pipeline/test-evidence.js";
export {
  observeTests,
  predictTests,
  sourcePath,
  type TestRecord,
  testPattern,
} from "./pipeline/test-history.js";
export { readReport } from "./report/read.js";
export {
  nothingReviewedSummary,
  quotaNote,
  unconfirmedCriticals,
  whollyUnreviewedCount,
} from "./report/report.js";
export { serializeOutput } from "./report/serialize.js";
export { reconcile } from "./rereview/reconcile.js";
export { CONTEXT_SOURCES, type ContextSource } from "./review/context-sources.js";
export {
  MARKDOWN_RULES_PATH,
  MAX_MARKDOWN_RULES_CHARS,
  repoRuleSchema,
} from "./rules/repo-rules.js";
export { matcher as exclusionMatcher } from "./select/select.js";
export { EVENTS_FILE, REPORT_FILE } from "./session/jsonl.js";
export { readResumedRun } from "./session/resume-read.js";
export { compareText } from "./text.js";
export { isUnsafeCodePoint } from "./unsafe-text.js";
