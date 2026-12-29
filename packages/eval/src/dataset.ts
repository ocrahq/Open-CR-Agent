import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { compareText } from "@open-cr-agent/core/internal";
import { z } from "zod";
import type { Instance, ReferenceComment } from "./instance.js";

// A fixed revision of the dataset, the one runs have been scored on since
// 2026-09, so a new cache holds the same file; DATASET_SHA256 is that file's.
export const DATASET_REVISION = "47be1d6df1e7faf222cf531587772d92f79fe6b2";
export const DATASET_URL = `https://huggingface.co/datasets/Alibaba-Aone/aacr-bench/resolve/${DATASET_REVISION}/dataset.json`;
const DATASET_SHA256 = "0804505f0a474765ce2840c832cfeaa6c4f0250dd6ccb169fe73c6758b245a86";

const recordSchema = z.object({
  project_main_language: z.string(),
  pr_url: z.url(),
  // Commit ids reach git as arguments; anything else could be read as an option.
  pr_source_commit: z.string().regex(/^[0-9a-f]{7,64}$/),
  pr_target_commit: z.string().regex(/^[0-9a-f]{7,64}$/),
  pr_change_line_count: z.coerce.number(),
  pr_category: z.string(),
  // Most references were written by a model, not a person.
  is_ai_comment: z.boolean().optional(),
  source_model: z.string().optional(),
  note: z.string(),
  path: z.string(),
  side: z.enum(["left", "right"]),
  from_line: z.coerce.number().nullable(),
  to_line: z.coerce.number().nullable(),
  category: z.string(),
  context: z.string(),
  label: z.coerce.number(),
});

export async function loadDataset(
  cachePath: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Instance[]> {
  return toInstances(await loadRecords(cachePath, fetchImpl));
}

export async function loadRecords(
  cachePath: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DatasetRecord[]> {
  let text: string;
  try {
    text = await readFile(cachePath, "utf8");
  } catch {
    const response = await fetchImpl(DATASET_URL);
    if (!response.ok) throw new Error(`Downloading AACR-Bench failed: HTTP ${response.status}`);
    text = await response.text();
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(cachePath, text);
  }
  return parseRecords(JSON.parse(text));
}

export type DatasetRecord = z.infer<typeof recordSchema>;

export function parseRecords(data: unknown): DatasetRecord[] {
  return z.array(recordSchema).parse(data);
}

// Only comments labeled correct are ground truth; the incorrect ones exist to
// evaluate comment filters, not reviewers.
export function toInstances(records: readonly DatasetRecord[]): Instance[] {
  const byPr = new Map<string, Instance>();
  for (const r of records) {
    let instance = byPr.get(r.pr_url);
    if (!instance) {
      instance = prInstance(r);
      byPr.set(r.pr_url, instance);
    }
    if (r.label === 1) instance.references.push(toReference(r));
  }
  // A result is resumed by filename. Retire a shared short id for every
  // member of its group so none inherits an ambiguous cached result. Use
  // the PR itself for the suffix, independent of row order and selection.
  const counts = new Map<string, number>();
  for (const instance of byPr.values()) {
    const key = instance.id.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const used = new Set<string>();
  for (const instance of byPr.values()) {
    if (counts.get(instance.id.toLowerCase()) !== 1) {
      const suffix = createHash("sha256")
        .update(JSON.stringify([instance.prUrl, instance.baseCommit, instance.headCommit]))
        .digest("hex")
        .slice(0, 12);
      instance.id += `-${suffix}`;
    }
    const key = instance.id.toLowerCase();
    if (used.has(key)) throw new Error(`duplicate AACR instance id: ${instance.id}`);
    used.add(key);
  }
  return [...byPr.values()].sort((a, b) => compareText(a.id, b.id));
}

// The pull request a row belongs to, without its references.
export function prInstance(r: DatasetRecord): Instance {
  const repo = new URL(r.pr_url).pathname.split("/").slice(1, 3).join("/");
  return {
    id: `${repo.replace("/", "__")}@${r.pr_target_commit.slice(0, 7)}`,
    repo,
    prUrl: r.pr_url,
    language: r.project_main_language,
    prCategory: r.pr_category,
    baseCommit: r.pr_source_commit,
    headCommit: r.pr_target_commit,
    changeLines: r.pr_change_line_count,
    references: [],
  };
}

export function toReference(r: DatasetRecord): ReferenceComment {
  return {
    path: r.path,
    side: r.side,
    fromLine: r.from_line,
    toLine: r.to_line,
    note: r.note,
    category: r.category,
    context: r.context,
  };
}

// The cached file a run read: a cache downloaded before the revision was
// pinned may hold another, which only its hash tells.
export async function datasetFile(
  cachePath: string,
): Promise<{ sha256: string; revision?: string }> {
  const sha256 = createHash("sha256")
    .update(await readFile(cachePath))
    .digest("hex");
  return sha256 === DATASET_SHA256 ? { sha256, revision: DATASET_REVISION } : { sha256 };
}
