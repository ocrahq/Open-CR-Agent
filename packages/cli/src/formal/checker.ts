import type { CheckTool, FormalChecker } from "@open-cr-agent/core";
import { runSmt, z3Entry } from "./smt.js";
import { runTlc, tlcInstall } from "./tlc.js";

// The solvers this installation can run for the formal checks (ADR-0091):
// Z3, when its optional package is installed, and TLC, where the machine
// has Java and the TLA+ tools.
export function formalChecker(env: NodeJS.ProcessEnv): FormalChecker {
  const z3 = z3Entry();
  const tlc = tlcInstall(env);
  const tools: readonly CheckTool[] = [
    ...(z3 === undefined ? [] : (["smt"] as const)),
    ...(tlc === undefined ? [] : (["tlc"] as const)),
  ];
  return {
    tools: async () => tools,
    async run(input, signal) {
      if (input.tool === "smt" && z3 !== undefined) return runSmt(z3, input.script, signal);
      if (input.tool === "tlc" && tlc !== undefined) {
        return runTlc(tlc, input.module, input.config, signal);
      }
      return { status: "failed", reason: "solver_failed" };
    },
  };
}
