import { z } from "zod";

// The most severe first: the order every list of findings and every count
// by severity follows.
export const SEVERITIES = ["critical", "warning", "suggestion"] as const;
export const severitySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof severitySchema>;

// Sorts the more severe first.
export function compareSeverity(a: Severity, b: Severity): number {
  return SEVERITIES.indexOf(a) - SEVERITIES.indexOf(b);
}

export function severityAtLeast(severity: Severity, floor: Severity): boolean {
  return compareSeverity(severity, floor) <= 0;
}

// A finding in a report is new or reported before; fixed and dismissed
// earlier findings are listed separately (report.rereview).
const findingStatusSchema = z.enum(["new", "unfixed"]);
export type FindingStatus = z.infer<typeof findingStatusSchema>;

const lineRangeSchema = z.object({
  start: z.number().int().positive(),
  end: z.number().int().positive(),
});
export type LineRange = z.infer<typeof lineRangeSchema>;

// The repository rule or team learning a finding applies (ADR-0080).
const findingRuleSchema = z.object({
  kind: z.enum(["rule", "learning"]),
  id: z.string().min(1),
});
export type FindingRule = z.infer<typeof findingRuleSchema>;

export const reportedFindingSchema = z.object({
  category: z.string().min(1),
  severity: severitySchema,
  file: z.string().min(1),
  existingCode: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  suggestion: z.string().optional(),
  evidence: z.array(z.string()).default([]),
  rule: findingRuleSchema.optional(),
});
export type ReportedFinding = z.infer<typeof reportedFindingSchema>;

// A finding as a review task reported it, with the model that answered.
export interface TaskFinding {
  reported: ReportedFinding;
  model?: string;
}

export const anchorMethodSchema = z.enum(["hunk", "file", "cross_file", "relocated", "file_level"]);
export type AnchorMethod = z.infer<typeof anchorMethodSchema>;

// Normalized line count and hash of the code a finding is anchored to, so a
// later review can tell whether that code still exists without storing it.
export interface QuoteSignature {
  lines: number;
  hash: string;
}

// What Verify concluded about a finding it kept. "unchecked" covers a skipped
// or failed verification. Refuted findings are dropped, so have no value here.
export const verificationSchema = z.enum(["confirmed", "uncertain", "unchecked"]);
export type Verification = z.infer<typeof verificationSchema>;

// Where a finding came from: the task that reported it (report.tasks names
// its reviewer, bundle, files and spend) and, when the runtime says, the
// model. The reviewer is on the finding itself.
export interface FindingProvenance {
  task: string;
  model?: string;
}

// A replacement for whole lines of the new file, which a platform offers as
// a committable suggestion (ADR-0029). The replacement is the lines' text
// joined by "\n", without a trailing newline; empty deletes them. Only a
// deterministic stage sets it, for exactly the finding's anchored lines.
export interface FindingFix {
  startLine: number;
  endLine: number;
  replacement: string;
}

// A formal check of one finding's claim (ADR-0089): a model of the code, in
// a solver's language, asked whether the property the finding says is broken
// can be broken. Evidence beside the finding, never part of the verdict.
export const CHECK_TOOLS = ["smt", "tlc"] as const;
export const checkToolSchema = z.enum(CHECK_TOOLS);
export type CheckTool = z.infer<typeof checkToolSchema>;

// What the solver said of the code as changed. not_run: nothing was shown,
// for the reason given.
export const CHECK_OUTCOMES = [
  "counterexample_found",
  "no_counterexample",
  "holds_under_assumptions",
  "not_run",
] as const;
const checkOutcomeSchema = z.enum(CHECK_OUTCOMES);
export type CheckOutcome = z.infer<typeof checkOutcomeSchema>;

// inexpressible: the model said the claim does not fit the tool.
// invalid_model: its specification broke the rules of ./smt.ts or ./tla.ts.
// vacuous: the code as changed or as fixed has no behaviour in the model.
// same_outcome: the fix did not change what the solver found.
export const CHECK_SKIPS = [
  "call_failed",
  "inexpressible",
  "invalid_model",
  "solver_failed",
  "timeout",
  "vacuous",
  "same_outcome",
] as const;
export const checkSkipSchema = z.enum(CHECK_SKIPS);
export type CheckSkip = z.infer<typeof checkSkipSchema>;

export type ShownOutcome = Exclude<CheckOutcome, "not_run">;

export interface ShownCheck {
  tool: CheckTool;
  outcome: ShownOutcome;
  // What must hold, in one sentence.
  property: string;
  // What the model takes for granted about the code it does not show.
  assumptions: string[];
  // The specification as the solver read it.
  model: string;
  // The input or the order of events that breaks the property.
  counterexample?: string;
}

export type FormalCheck = ShownCheck | { tool: CheckTool; outcome: "not_run"; reason: CheckSkip };

export interface Finding extends ReportedFinding {
  id: string;
  fingerprint: string;
  reviewer: string;
  provenance: FindingProvenance;
  lineRange?: LineRange;
  // ambiguous: the quote fitted several places, so the finding is file-level.
  anchor: { method: AnchorMethod; inDiff: boolean; ambiguous?: true };
  status: FindingStatus;
  // --ultra keeps findings the judge would drop and marks them instead.
  lowConfidence?: boolean;
  // Absent when the finding is not anchored to lines.
  quote?: QuoteSignature;
  fix?: FindingFix;
  // What a solver found about the claim (ADR-0089): evidence, which nothing
  // that decides the verdict reads.
  checks?: FormalCheck[];
  // Set by Verify; absent before it runs, which counts as "unchecked".
  verification?: Verification;
  // Verify found the problem already in the code the change touches: the
  // change did not bring it in.
  preExisting?: true;
  // Carried from the earlier review when people replied to this finding.
  replies?: string[];
}

export type FileChangeKind = "added" | "modified" | "deleted" | "renamed";

export type DiffLine =
  | { kind: "context"; content: string; oldLine: number; newLine: number }
  | { kind: "add"; content: string; newLine: number }
  | { kind: "delete"; content: string; oldLine: number };

export interface Hunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface FileDiff {
  oldPath: string;
  newPath: string;
  kind: FileChangeKind;
  isBinary: boolean;
  additions: number;
  deletions: number;
  hunks: Hunk[];
  patch: string;
}

export interface ChangeRequest {
  id: string;
  title: string;
  description: string;
  baseSha: string;
  headSha: string;
  // The head branch, where the platform names one: trackers' task keys are
  // often in it (ADR-0052).
  branch?: string;
  // Someone entitled to overrule the verdict did so for this head commit:
  // a blocking verdict then no longer fails the run. The verdict is kept.
  override?: { by: string; reason: string };
  // `@ocra-cloud remember <note>` comments from people with write access: what
  // they want future reviews to know (ADR-0040). `ref` names the comment.
  remember?: { by: string; note: string; ref: string }[];
  // Findings of the earlier review that someone with write access declined
  // in their thread, with what they said (ADR-0069).
  declined?: { by: string; fingerprint: string; title: string; file: string; reason: string }[];
}

export const riskTierSchema = z.enum(["trivial", "lite", "full"]);
export type RiskTier = z.infer<typeof riskTierSchema>;
// Lowest first: the matrix ranks tiers by their place here.
export const RISK_TIERS = riskTierSchema.options;

export const verdictSchema = z.enum([
  "approved",
  "approved_with_comments",
  "minor_issues",
  "significant_concerns",
]);
export type Verdict = z.infer<typeof verdictSchema>;

// What a platform remembers of an earlier review of the same change.
export interface PriorFinding {
  fingerprint: string;
  title: string;
  file: string;
  severity: Severity;
  // Whether the platform already shows it as an inline comment.
  commented: boolean;
  // A person resolved or declined it ("won't fix"); it stays quiet unless it gets worse.
  dismissed?: boolean;
  // Absent for findings without anchored lines and in state written before
  // it existed; such findings are never judged fixed by their code alone.
  quote?: QuoteSignature;
  verification?: Verification;
  // The reviewer that reported it, so a fix or a dismissal is credited to it
  // after the finding itself is gone; absent in state written before it existed.
  reviewer?: string;
}

export interface PriorReview {
  findings: PriorFinding[];
  // Set when the platform can tell what changed since the earlier review:
  // the files that differ between its head and this one, plus files it did
  // not finish. Only those are reviewed again; absent means review everything.
  changedSince?: { head: string; files: string[] };
  // Why everything is reviewed again although an earlier review exists.
  fullReviewReason?: string;
  // The risk tier the earlier review ran at. A higher tier now brings in
  // reviewers the unchanged files never had, so they are reviewed again.
  tier?: RiskTier;
  // Replies to ocra's earlier inline comments by fingerprint, including
  // comments on findings no longer tracked (dropped earlier), so a finding a
  // reply argued away does not come back without its reply.
  replies?: Readonly<Record<string, readonly string[]>>;
}
