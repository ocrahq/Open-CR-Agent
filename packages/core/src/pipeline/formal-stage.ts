import { roleCall } from "../agent/settings.js";
import type { Usage } from "../contracts.js";
import type { Finding } from "../domain.js";
import {
  DEFAULT_MAX_FORMAL_CHECKS,
  type FormalCheckSummary,
  runFormalChecks,
} from "../formal/run.js";
import type { StageContext } from "./execute-stage.js";
import type { FixStage } from "./fix-stage.js";

export interface FormalStage {
  findings: Finding[];
  // Absent when the stage did not run.
  summary?: FormalCheckSummary;
  usage: Usage[];
  warnings: string[];
}

// Last, on the findings the report keeps and with their fixes, so nothing a
// check finds can reach Verify, the judge or the verdict (ADR-0089).
export async function formalStage(
  { findings }: FixStage,
  { options, settings, plan, spendLimit, signal }: StageContext,
): Promise<FormalStage> {
  if (!settings.formalChecks) return { findings, usage: [], warnings: [] };
  if (!options.formalChecker) {
    return {
      findings,
      usage: [],
      warnings: ["formal checks were asked for, but no solver was given: none was run"],
    };
  }
  const checked = await runFormalChecks(findings, {
    runtime: options.runtime,
    checker: options.formalChecker,
    diffs: plan.selected,
    context: plan.context,
    signal,
    concurrency: settings.concurrency,
    maxChecks: DEFAULT_MAX_FORMAL_CHECKS,
    spendLimit,
    call: roleCall("verifier", options),
  });
  return {
    findings: checked.findings,
    summary: checked.summary,
    usage: checked.usage,
    warnings: checked.warnings,
  };
}
