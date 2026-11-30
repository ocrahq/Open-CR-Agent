import { randomUUID } from "node:crypto";
import type { Anchor } from "../anchor/anchor.js";
import { normalizeSnippet } from "../anchor/match.js";
import { quoteSignature } from "../anchor/quote.js";
import {
  compareSeverity,
  type Finding,
  type FindingProvenance,
  type ReportedFinding,
} from "../domain.js";
import { shortHash } from "../hash.js";
import { compareText } from "../text.js";

export function fingerprint(category: string, file: string, existingCode: string): string {
  const key = [category, file, ...normalizeSnippet(existingCode)].join("\n");
  return shortHash(key);
}

// content is the anchored file at head, when the anchor found lines in it.
export function toFinding(
  reported: ReportedFinding,
  reviewer: string,
  provenance: FindingProvenance,
  anchor: Anchor,
  content?: string,
): Finding {
  const finding: Finding = {
    ...reported,
    file: anchor.file,
    id: randomUUID(),
    fingerprint: fingerprint(reported.category, anchor.file, reported.existingCode),
    reviewer,
    provenance,
    anchor: {
      method: anchor.method,
      inDiff: anchor.inDiff,
      ...(anchor.ambiguous ? { ambiguous: true as const } : {}),
    },
    status: "new",
  };
  if (anchor.lineRange) {
    finding.lineRange = anchor.lineRange;
    const quote = content === undefined ? undefined : quoteSignature(content, anchor.lineRange);
    if (quote) finding.quote = quote;
  }
  return finding;
}

// The most severe copy wins whole: its title and explanation describe the
// severity it carries. Among equally severe copies the one verification
// already has (`checked`, by id) wins, so it is not checked twice.
export function dedupeFindings(
  findings: readonly Finding[],
  checked: ReadonlySet<string> = new Set(),
): Finding[] {
  const byFingerprint = new Map<string, Finding>();
  for (const finding of findings) {
    const existing = byFingerprint.get(finding.fingerprint);
    const rank = existing && compareSeverity(existing.severity, finding.severity);
    if (
      rank === undefined ||
      rank > 0 ||
      (rank === 0 && checked.has(finding.id) && !checked.has(existing?.id ?? ""))
    ) {
      byFingerprint.set(finding.fingerprint, finding);
    }
  }
  return [...byFingerprint.values()];
}

// A report's order: the most severe first, then by place, paths in git's order.
export function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort(
    (a, b) =>
      compareSeverity(a.severity, b.severity) ||
      compareText(a.file, b.file) ||
      (a.lineRange?.start ?? 0) - (b.lineRange?.start ?? 0),
  );
}
