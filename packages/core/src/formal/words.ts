import type { CheckTool, ShownOutcome } from "../domain.js";

// How every surface names a formal check's solver and what it found.
export const CHECK_TOOL_NAME: Record<CheckTool, string> = {
  smt: "Z3 (SMT)",
  tlc: "TLC (TLA+)",
};

export const CHECK_OUTCOME_WORDS: Record<ShownOutcome, string> = {
  counterexample_found: "counterexample found",
  no_counterexample: "no counterexample found",
  holds_under_assumptions: "holds under the stated assumptions",
};
