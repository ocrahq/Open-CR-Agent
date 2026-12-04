import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Instance } from "./instance.js";

// The offline Code Review Bench as evals/crb/cases.json pins it: the
// bench's pull requests and golden comments, with the commits a local
// review needs (evals/crb/README.md).

const commit = z.string().regex(/^[0-9a-f]{40}$/);

const caseSchema = z.strictObject({
  // Ids become file names in a run directory.
  id: z.string().regex(/^[\w][\w.-]*$/),
  project: z.string().min(1),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  prUrl: z.url(),
  title: z.string(),
  language: z.string().min(1),
  baseCommit: commit,
  headCommit: commit,
  changeLines: z.int().nonnegative(),
  comments: z
    .array(
      z.strictObject({
        comment: z.string().min(1),
        severity: z.enum(["Low", "Medium", "High", "Critical"]),
        category: z.string().min(1),
      }),
    )
    .min(1),
});

const fileSchema = z.strictObject({
  source: z.strictObject({ repository: z.string(), revision: commit, path: z.string() }),
  cases: z.array(caseSchema),
});

export const CRB_CASES_FILE = "evals/crb/cases.json";

export async function loadCrb(file: string): Promise<Instance[]> {
  return toInstances(JSON.parse(await readFile(file, "utf8")));
}

export function toInstances(data: unknown): Instance[] {
  const { cases } = fileSchema.parse(data);
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`Code Review Bench case "${c.id}" is listed twice`);
    ids.add(c.id);
  }
  return cases.map((c) => ({
    id: c.id,
    repo: c.repo,
    prUrl: c.prUrl,
    language: c.language,
    prCategory: c.project,
    baseCommit: c.baseCommit,
    headCommit: c.headCommit,
    changeLines: c.changeLines,
    references: c.comments.map((g) => ({
      path: "",
      side: "right" as const,
      fromLine: null,
      toLine: null,
      note: g.comment,
      category: g.category,
      context: g.severity,
    })),
    crb: { title: c.title, project: c.project },
  }));
}
