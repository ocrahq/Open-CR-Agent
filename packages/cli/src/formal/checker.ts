import type { CheckTool, FormalChecker } from "@open-cr-agent/core";
import { runSmt, z3Entry } from "./smt.js";

// The solvers this installation can run for the formal checks (ADR-0089):
// Z3, when its optional package is installed.
export function formalChecker(): FormalChecker {
  const entry = z3Entry();
  const tools: readonly CheckTool[] = entry === undefined ? [] : ["smt"];
  return {
    tools: async () => tools,
    async run(input, signal) {
      if (input.tool !== "smt" || entry === undefined) {
        return { status: "failed", reason: "solver_failed" };
      }
      return runSmt(entry, input.script, signal);
    },
  };
}
