import { type SharedTestEvidence, sharedTestEvidenceSchema } from "@open-cr-agent/cloud-contract";
import type { ReviewReport } from "@open-cr-agent/core";
import { exclusionMatcher, testEvidence } from "@open-cr-agent/core/internal";
import {
  EvidenceLimitError,
  evidenceDiff,
  evidenceSnapshot,
} from "@open-cr-agent/vcs-local/internal";
import { originRepository } from "../repository-id.js";

type Scope = { root: string; exclude: readonly string[] };
type Review = {
  changeRequest: Pick<ReviewReport["changeRequest"], "headSha" | "baseSha">;
  coverage: ReviewReport["coverage"];
};

// One projection per run, with no source or history. A key alone records
// a fixed size limit. Always recheck origin, even on a hit.
export type TestProjection = { key: string; evidence?: SharedTestEvidence };
type Cache = { projection?: TestProjection };

// Consent gates the scan, not just its result. No network fallback for missing revisions.
export async function sharedTests(
  report: Review,
  repository: string,
  scope: Scope,
  cache?: Cache,
): Promise<SharedTestEvidence | undefined> {
  let key: string | undefined;
  try {
    const { root, exclude } = scope;
    if ((await originRepository(root)) !== repository) return;
    const { baseSha, headSha } = report.changeRequest;
    const reviewed = new Set(
      report.coverage.filter((c) => c.status === "reviewed").map((c) => c.path),
    );
    key = JSON.stringify([root, repository, baseSha, headSha, exclude, [...reviewed].sort()]);
    if (cache?.projection?.key === key) return cache.projection.evidence;
    const diff = await evidenceDiff(root, baseSha, headSha);
    if (!diff) return;
    const { changes } = diff;
    const excluded = exclusionMatcher(exclude);
    const selected = changes.filter((c) => reviewed.has(c.path) && !excluded(c.path));
    if (!selected.length) return;
    // Read the same tree the PR changed. Keep the platform's target SHA
    // in the upload and cache key so a changed target invalidates both.
    const input = await evidenceSnapshot(root, diff.base, selected, excluded);
    const ignored = changes
      .filter((c) => !reviewed.has(c.path) || excluded(c.path))
      .map((c) => c.path);
    const picks = testEvidence(
      input,
      selected.map((c) => c.path),
      ignored,
    ).picks;
    const suggestions: SharedTestEvidence["suggestions"] = [];
    for (const item of picks) {
      const { path, via, pressure, together, coChanges, lastSharedAgo } = item;
      const source = together[0];
      // Multi-source totals do not describe the first pair.
      const history =
        together.length === 1 && source && lastSharedAgo !== undefined
          ? { source, commits: coChanges, lastSharedAgo }
          : undefined;
      if (!history && !pressure && !via.length) continue;
      suggestions.push({
        path,
        ...(via.length ? { via } : {}),
        ...(history ? { history } : {}),
        ...(pressure
          ? {
              rule: {
                source: pressure.path,
                lines: pressure.lines,
                limit: pressure.limit,
                kind: "line_limit",
              },
            }
          : {}),
      });
    }
    const evidence = sharedTestEvidenceSchema.safeParse({
      version: 1,
      baseSha,
      historyDepth: input.history.length,
      suggestions,
    }).data;
    if (cache && evidence) cache.projection = { key, evidence };
    return evidence;
  } catch (error) {
    if (cache && key && error instanceof EvidenceLimitError) cache.projection = { key };
    return;
  }
}
