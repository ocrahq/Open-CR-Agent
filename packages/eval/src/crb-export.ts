import type { Instance } from "./instance.js";
import type { InstanceResult } from "./results.js";
import { toGeneratedComment } from "./score.js";

export const CRB_EXPORT_FILE = "benchmark_data.json";
const TOOL = "ocra";

// A run's reviews in the shape of the bench's own results/benchmark_data.json,
// so its extraction, dedup and judge steps can score them with the judges its
// leaderboard uses. Only reviewed cases: a failed review is not an empty one.
export function benchmarkData(
  instances: readonly Instance[],
  results: readonly InstanceResult[],
  createdAt: string,
): Record<string, unknown> {
  const byId = new Map(results.map((r) => [r.id, r]));
  const data: Record<string, unknown> = {};
  for (const instance of instances) {
    const result = byId.get(instance.id);
    if (!instance.crb || result?.status !== "reviewed") continue;
    data[instance.prUrl] = {
      pr_title: instance.crb.title,
      source_repo: instance.crb.project,
      golden_comments: instance.references.map((r) => ({
        comment: r.note,
        severity: r.context,
        category: r.category,
      })),
      reviews: [
        {
          tool: TOOL,
          pr_url: instance.prUrl,
          review_comments: result.findings.map((finding) => ({
            path: finding.file,
            line: finding.lines?.end ?? null,
            body: toGeneratedComment(finding).note,
            created_at: createdAt,
          })),
        },
      ],
    };
  }
  return data;
}
