import type { Finding } from "@open-cr-agent/core";
import type { StoredFinding } from "@open-cr-agent/core/internal";
import { EXIT } from "../../io/exit.js";
import { runMendRound } from "../mend-round.js";
import type { ReviewDeps } from "../review/deps.js";
import { unfinishedReviewCode } from "../review/exit-code.js";
import type { ReviewIo } from "../review/resolve-run.js";
import { reviewOnce } from "../review/review-once.js";
import { applyEdits } from "./apply.js";

export interface Prepared {
  counts: { critical: number; warning: number; suggestion: number };
  fixed: { title: string; file: string }[];
  // Critical findings and warnings ocra did not fix: the person's.
  left: number;
  paths: string[];
  costUsd: number;
}

// What Ship fixes on its own: a critical finding or a warning the change
// brought in, not one marked low confidence. Suggestions stay the author's.
function shipFixes(f: Finding): boolean {
  return (
    (f.severity === "critical" || f.severity === "warning") &&
    f.lowConfidence !== true &&
    f.preExisting !== true
  );
}

function stored(f: Finding): StoredFinding {
  return {
    fingerprint: f.fingerprint,
    reviewer: f.reviewer,
    severity: f.severity,
    category: f.category,
    file: f.file,
    title: f.title,
    body: f.body,
    ...(f.suggestion ? { suggestion: f.suggestion } : {}),
    existingCode: f.existingCode,
  };
}

// Reviews the branch's commits since `from`, as ocra review --from would, and
// writes the checked fixes for what Ship fixes into the clone, uncommitted.
export async function reviewAndFix(
  root: string,
  from: string,
  head: string,
  options: { maxCostUsd?: number; signal: AbortSignal },
  io: ReviewIo,
  deps: ReviewDeps,
): Promise<Prepared | "interrupted" | "error" | "incomplete"> {
  const target = { mode: "range" as const, from, to: "HEAD" };
  const report = await reviewOnce(
    { target, ...(options.maxCostUsd !== undefined ? { maxCostUsd: options.maxCostUsd } : {}) },
    options.signal,
    () => {},
    io,
    deps,
  );
  if (options.signal.aborted) return "interrupted";
  const unfinished = unfinishedReviewCode(report, io.err);
  if (unfinished === EXIT.error) return "error";
  if (unfinished === EXIT.incomplete) return "incomplete";
  const count = (s: Finding["severity"]) => report.findings.filter((f) => f.severity === s).length;
  const counts = {
    critical: count("critical"),
    warning: count("warning"),
    suggestion: count("suggestion"),
  };
  const findings = report.findings.filter(shipFixes).map(stored);
  const reviewCost = report.usage.costUsd;
  if (findings.length === 0) return { counts, fixed: [], left: 0, paths: [], costUsd: reviewCost };
  const ran = await runMendRound(
    { target, format: "text" },
    {
      findings,
      level: "propose",
      protectedPaths: [],
      expectedHead: head,
      ...(options.maxCostUsd !== undefined ? { maxCostUsd: options.maxCostUsd } : {}),
    },
    io,
    deps,
  );
  if (ran === "interrupted") return "interrupted";
  const proposed = ran.result.items.filter((i) => i.outcome === "proposed");
  const byPrint = new Map(findings.map((f) => [f.fingerprint, f]));
  const paths = await applyEdits(
    root,
    proposed.flatMap((i) => i.edits),
  );
  return {
    counts,
    fixed: proposed.flatMap((i) => {
      const f = byPrint.get(i.fingerprint);
      return f ? [{ title: f.title, file: f.file }] : [];
    }),
    left: findings.length - proposed.length,
    paths,
    costUsd: reviewCost + ran.usage.costUsd,
  };
}
