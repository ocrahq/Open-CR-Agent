import {
  isBlocking,
  isIncompleteReview,
  type PriorFinding,
  type ReviewReport,
  type Severity,
} from "@open-cr-agent/core";
import { SEVERITIES } from "@open-cr-agent/core/internal";

// "2 criticals", "1 warning": the severities that have findings, most severe first.
export function severityCounts(findings: readonly { severity: Severity }[]): string[] {
  return SEVERITIES.flatMap((severity) => {
    const n = findings.filter((f) => f.severity === severity).length;
    return n === 0 ? [] : [`${n} ${severity}${n === 1 ? "" : "s"}`];
  });
}

// Earlier findings this run did not report again and the verdict still counts.
function carried(rereview: ReviewReport["rereview"]): PriorFinding[] {
  if (!rereview) return [];
  return [...rereview.notReproduced, ...rereview.unchanged, ...rereview.notRechecked];
}

// Only a critical finding the verifier confirmed blocks (decideVerdict), so
// the line names how many there are instead of leaving the verdict's words
// to be read as a gate.
function blocking(report: ReviewReport): string {
  if (isBlocking(report)) {
    const confirmed = [
      ...report.findings.filter((f) => !f.lowConfidence && !f.preExisting),
      ...carried(report.rereview),
    ].filter((f) => f.severity === "critical" && f.verification === "confirmed").length;
    return `**Blocking: ${confirmed} verified critical${confirmed === 1 ? "" : "s"}**`;
  }
  if (report.verdict === "significant_concerns") return "**Not blocking: overridden**";
  return isIncompleteReview(report)
    ? "**Nothing blocking in what was reviewed**"
    : "**Nothing blocking**";
}

// Whether anything blocks the merge, what was found now, what is still open
// from before, and the tier: the one line read before anything else.
export function standingLine(report: ReviewReport, nothingReviewed: boolean): string {
  const tier = `risk tier \`${report.tier}\``;
  if (nothingReviewed) return `Risk tier \`${report.tier}\``;
  const earlier = severityCounts(carried(report.rereview));
  return [
    blocking(report),
    ...severityCounts(report.findings),
    ...(earlier.length > 0 ? [`still open from earlier: ${earlier.join(", ")}`] : []),
    tier,
  ].join(" · ");
}
