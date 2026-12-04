import type { Instance } from "./instance.js";
import { matchComments, type SemanticJudge } from "./match.js";
import type { InstanceResult } from "./results.js";
import { toGeneratedComment } from "./score.js";
import { ratio } from "./stats.js";

// The bench's scoring profiles: which categories of golden comment count. A
// finding that matches a comment outside the profile is neither a hit nor a
// false positive.
const STRICT = ["bug", "security", "concurrency", "data", "api"];
const CORE = [...STRICT, "perf", "test_gap", "doc_defect"];
export const CRB_PROFILES = ["strict", "core", "all"] as const;
type CrbProfile = (typeof CRB_PROFILES)[number];

function counts(profile: CrbProfile, category: string): boolean {
  if (profile === "all") return true;
  return (profile === "strict" ? STRICT : CORE).includes(category);
}

interface CrbProfileScore {
  golden: number;
  matched: number;
  findings: number;
  matchedExcluded: number;
  precision: number;
  recall: number;
  f1: number;
  // Recall weighted four times precision: the bench's headline.
  f2: number;
}

export interface CrbSummary {
  profiles: Record<CrbProfile, CrbProfileScore>;
}

export async function scoreCrb(
  instances: readonly Instance[],
  results: readonly InstanceResult[],
  judge: SemanticJudge,
): Promise<CrbSummary | undefined> {
  const byId = new Map(results.map((r) => [r.id, r]));
  const reviewed = instances.filter((i) => i.crb && byId.get(i.id)?.status === "reviewed");
  if (reviewed.length === 0) return undefined;
  const tally = Object.fromEntries(
    CRB_PROFILES.map((p) => [p, { golden: 0, matched: 0, findings: 0, matchedExcluded: 0 }]),
  ) as Record<
    CrbProfile,
    Pick<CrbProfileScore, "golden" | "matched" | "findings" | "matchedExcluded">
  >;
  for (const instance of reviewed) {
    const findings = byId.get(instance.id)?.findings ?? [];
    const matches = await matchComments(
      instance.references,
      findings.map(toGeneratedComment),
      judge,
    );
    for (const profile of CRB_PROFILES) {
      const t = tally[profile];
      t.findings += findings.length;
      for (const match of matches) {
        const inProfile = counts(profile, match.reference.category);
        if (inProfile) t.golden += 1;
        if (!match.semanticMatch) continue;
        if (inProfile) t.matched += 1;
        else t.matchedExcluded += 1;
      }
    }
  }
  return {
    profiles: Object.fromEntries(
      CRB_PROFILES.map((p) => {
        const t = tally[p];
        const precision = ratio(t.matched, t.findings - t.matchedExcluded);
        const recall = ratio(t.matched, t.golden);
        return [
          p,
          {
            ...t,
            precision,
            recall,
            f1: fBeta(precision, recall, 1),
            f2: fBeta(precision, recall, 2),
          },
        ];
      }),
    ) as Record<CrbProfile, CrbProfileScore>,
  };
}

function fBeta(precision: number, recall: number, beta: number): number {
  const b2 = beta * beta;
  return ratio((1 + b2) * precision * recall, b2 * precision + recall);
}
