// Helpers shared by ocra's platform adapters and their tests.
// The internal entry may change in any release.

export { type CheckOutcome, checkOutcome, runningOutcome, stoppedOutcome } from "./check.js";
export { LOG_TAIL_BYTES } from "./checks.js";
export { declinesFinding } from "./declined.js";
export {
  type PlatformApi,
  pageInfoSchema,
  sendRepeatableGraphql,
  sendWithRetry,
} from "./http.js";
export { safeMarkdown } from "./neutralize.js";
export { renderSummary } from "./render.js";
export { severityCounts } from "./standing.js";
export { MAX_WRITTEN_STATE_CHARS, readState, SUMMARY_MARKER, writeState } from "./state.js";
