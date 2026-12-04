import type { FormalChecker, SolverAnswer, SolverInput } from "../contracts.js";
import type { CheckTool } from "../domain.js";

export const SMT_MODEL = [
  "(declare-const fix_applied Bool)",
  "(declare-const n Int)",
  "(assert (>= n 0))",
  "(define-fun last () Int (ite fix_applied (- n 1) n))",
].join("\n");
export const SMT_VIOLATION = "(>= last n)";

export const specification = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    expressible: true,
    property: "The loop never reads past the last element.",
    assumptions: ["n is the array's length."],
    model: SMT_MODEL,
    violation: SMT_VIOLATION,
    ...overrides,
  });

const fixed = (input: SolverInput) =>
  input.tool === "smt"
    ? input.script.includes("(assert fix_applied)")
    : input.config.includes("FixApplied = TRUE");
const asksViolation = (input: SolverInput) =>
  input.tool === "tlc" || input.script.includes(`(assert ${SMT_VIOLATION})`);

const found: SolverAnswer = { status: "found", witness: "n -> 0" };

// A solver that answers by rule: by default the code as changed breaks the
// property, the fixed code does not, and both have behaviour.
export function fakeChecker(
  answer: (input: SolverInput, is: { fixed: boolean; violation: boolean }) => SolverAnswer = (
    _input,
    is,
  ) => (is.violation && is.fixed ? { status: "none", states: 12 } : found),
  tools: readonly CheckTool[] = ["smt"],
): FormalChecker & { inputs: SolverInput[] } {
  const inputs: SolverInput[] = [];
  return {
    inputs,
    tools: async () => tools,
    async run(input) {
      inputs.push(input);
      return answer(input, { fixed: fixed(input), violation: asksViolation(input) });
    },
  };
}
