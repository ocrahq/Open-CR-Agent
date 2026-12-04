import { mapWithConcurrency } from "../agent/pool.js";
import type { ReviewContext } from "../contracts.js";
import type { FileDiff } from "../domain.js";
import { errorMessage } from "../errors.js";
import type { SarifLog } from "./schema.js";

// Analyzers the run starts itself (ADR-0090): each is given the reviewed
// files as text and answers a SARIF log, which joins the evidence of
// ADR-0042. The files are read through the review's access policy, so an
// analyzer sees nothing a reviewer could not.

// A reviewed file: its path in the repository and its text at the head.
export interface SourceFile {
  path: string;
  text: string;
}

// Throwing costs the run a warning, never the review.
export interface ChangeAnalyzer {
  name: string;
  analyze(files: readonly SourceFile[], signal: AbortSignal): Promise<SarifLog>;
}

export const MAX_ANALYZED_FILES = 500;
export const MAX_ANALYZED_FILE_BYTES = 1_000_000;
const MAX_ANALYZED_BYTES = 50_000_000;
const READ_CONCURRENCY = 8;

export async function runAnalyzers(
  analyzers: readonly ChangeAnalyzer[],
  diffs: readonly FileDiff[],
  context: Pick<ReviewContext, "readFile">,
  signal: AbortSignal,
): Promise<{ logs: SarifLog[]; warnings: string[] }> {
  if (analyzers.length === 0) return { logs: [], warnings: [] };
  const { files, leftOut } = await sourceFiles(diffs, context);
  const warnings =
    leftOut > 0
      ? [`${leftOut} file(s) were not given to the analyzers: too large, or over the limit`]
      : [];
  if (files.length === 0) return { logs: [], warnings };
  const logs: SarifLog[] = [];
  for (const analyzer of analyzers) {
    try {
      logs.push(await analyzer.analyze(files, signal));
    } catch (error) {
      signal.throwIfAborted();
      warnings.push(`${analyzer.name} did not run: ${errorMessage(error)}`);
    }
  }
  return { logs, warnings };
}

async function sourceFiles(
  diffs: readonly FileDiff[],
  context: Pick<ReviewContext, "readFile">,
): Promise<{ files: SourceFile[]; leftOut: number }> {
  const present = diffs.filter((d) => d.kind !== "deleted" && !d.isBinary);
  const candidates = present.slice(0, MAX_ANALYZED_FILES);
  const read = await mapWithConcurrency(candidates, READ_CONCURRENCY, async (d) => ({
    path: d.newPath,
    text: await context.readFile(d.newPath),
  }));
  const files: SourceFile[] = [];
  let leftOut = present.length - candidates.length;
  let total = 0;
  for (const { path, text } of read) {
    // Unreadable: a secret path, or gone at the head. Nothing to say about it.
    if (text === undefined) continue;
    const bytes = Buffer.byteLength(text);
    if (bytes > MAX_ANALYZED_FILE_BYTES || total + bytes > MAX_ANALYZED_BYTES) {
      leftOut += 1;
      continue;
    }
    total += bytes;
    files.push({ path, text });
  }
  return { files, leftOut };
}
