import {
  CHECK_OUTCOME_WORDS,
  CHECK_TOOL_NAME,
  type FormalCheck,
  type ShownCheck,
} from "@open-cr-agent/core";
import { safeLine, safeMarkdown } from "./neutralize.js";

const LANGUAGE: Record<ShownCheck["tool"], string> = { smt: "smt2", tlc: "tla" };

// Folded under the finding: what a solver found about its claim (ADR-0091),
// for whoever wants to check the model. A check that did not run shows nothing.
export function formalCheckSections(checks: readonly FormalCheck[]): string[] {
  return checks.flatMap((check) => (check.outcome === "not_run" ? [] : section(check)));
}

function section(check: ShownCheck): string[] {
  return [
    "",
    `<details><summary>Formal check: ${CHECK_OUTCOME_WORDS[check.outcome]} · ${CHECK_TOOL_NAME[check.tool]}</summary>`,
    "",
    `**Property:** ${safeLine(check.property)}`,
    ...(check.assumptions.length > 0
      ? ["", "**Assumptions:**", ...check.assumptions.map((a) => `- ${safeLine(a)}`)]
      : []),
    ...(check.counterexample === undefined
      ? []
      : ["", "**Counterexample:**", "", codeBlock(check.counterexample, "text")]),
    "",
    "**Specification:**",
    "",
    codeBlock(check.model, LANGUAGE[check.tool]),
    "",
    "<sub>Evidence only: a model wrote this specification from the code shown, and the same specification with the proposed fix applied gives the opposite result. It does not change the finding or the verdict.</sub>",
    "",
    "</details>",
  ];
}

// The fence is longer than any backtick run inside, so the text cannot close
// it; safeMarkdown still rewrites ocra's markers and commands in code.
function codeBlock(text: string, language: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return safeMarkdown(`${fence}${language}\n${text}\n${fence}`, { startsLine: true });
}
