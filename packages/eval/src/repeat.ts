import { join } from "node:path";
import { isNotFound } from "@open-cr-agent/core/internal";
import { z } from "zod";
import { formatInterval, formatValue, METRICS, type SavedSummary } from "./compare.js";
import { readJson } from "./golden.js";
import { confidenceInterval, type Interval } from "./interval.js";
import { renderProvenance } from "./provenance.js";
import { checkRunFile } from "./run-files.js";
import { mean } from "./stats.js";

// A run made with --repeat k: k ordinary runs in r1/ … rk/ under the run
// directory, and this file beside them.
export const REPEATS_FILE = "repeats.json";

export function repetitionDir(runDir: string, n: number): string {
  return join(runDir, `r${n}`);
}

export interface Repetition {
  name: string;
  saved: SavedSummary;
}

// Runs the selection k times, one after another. --max-cost-usd bounds the
// repetitions together: each gets what the earlier ones left. A repetition
// that already finished is resumed like any run, at no new cost.
export async function repeatRuns(
  runDir: string,
  repeat: number,
  maxCostUsd: number | undefined,
  log: (message: string) => void,
  runOnce: (dir: string, n: number, maxCostUsd: number | undefined) => Promise<SavedSummary>,
): Promise<Repetition[]> {
  const runs: Repetition[] = [];
  let spent = 0;
  for (let n = 1; n <= repeat; n++) {
    log(`repetition ${n} of ${repeat}`);
    const left = maxCostUsd === undefined ? undefined : Math.max(0, maxCostUsd - spent);
    const saved = await runOnce(repetitionDir(runDir, n), n, left);
    spent += saved.summary.usage.costUsd;
    runs.push({ name: `r${n}`, saved });
  }
  return runs;
}

export interface RepeatSummary {
  repeat: number;
  runs: string[];
  // By metric name: each run's value, and the 95% interval of their mean.
  metrics: Record<string, { values: number[]; interval?: Interval }>;
}

export function summarizeRepeats(runs: readonly Repetition[]): RepeatSummary {
  const metrics: RepeatSummary["metrics"] = {};
  for (const metric of METRICS.filter((m) => m.interval)) {
    const values = runs.map((r) => metric.value(r.saved));
    if (values.some((v) => v === undefined)) continue;
    const numbers = values as number[];
    const interval = confidenceInterval(numbers);
    metrics[metric.name] = { values: numbers, ...(interval ? { interval } : {}) };
  }
  return { repeat: runs.length, runs: runs.map((r) => r.name), metrics };
}

export function renderRepeats(label: string, summary: RepeatSummary, first?: SavedSummary): string {
  const rows = Object.entries(summary.metrics).map(([name, m]) => {
    return `| ${name} | ${formatValue(mean(m.values), true)} | ${m.interval ? formatInterval(m.interval, true) : "needs two runs"} | ${m.values.map((v) => formatValue(v, true)).join(", ")} |`;
  });
  return [
    `# Repeated run ${label} (${summary.repeat} runs)`,
    "",
    ...(first ? [`- Provenance: ${renderProvenance(first.summary.provenance)}`, ""] : []),
    "| Metric | Mean | 95% CI | Runs |",
    "|---|---|---|---|",
    ...rows,
    "",
    "The interval is a Student t interval over the runs' values: mean ± t(0.975, k−1) · s/√k. `ocra-eval compare` calls a change better or worse only when a two-sample t test finds it significant, and otherwise says how large a change the runs could have detected. Each run's own summary is in its directory.",
    "",
  ].join("\n");
}

// Read only the index. Older files may omit the count or the metrics.
const repeatIndex = z.object({
  repeat: z.int().positive().optional(),
  runs: z.array(z.string()).min(1),
});

export async function readRepeats(runDir: string): Promise<{ runs: string[] } | undefined> {
  const path = join(runDir, REPEATS_FILE);
  let data: unknown;
  try {
    data = await readJson(path);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
  const index = repeatIndex.safeParse(data);
  if (!index.success)
    throw new Error(`${path} needs a nonempty run list and a positive count if specified`);
  const { runs, repeat } = index.data;
  if (repeat !== undefined && repeat !== runs.length)
    throw new Error(`${path} lists ${runs.length} runs but declares ${repeat}`);
  if (new Set(runs).size !== runs.length) throw new Error(`${path} lists a run more than once`);
  return { runs: runs.map(safeName) };
}

// A run directory's summaries: one, or one per repetition.
export async function loadRuns(dir: string): Promise<{ summaries: SavedSummary[]; ids: string[] }> {
  const repeats = await readRepeats(dir);
  const dirs = repeats ? repeats.runs.map((name) => join(dir, name)) : [dir];
  const summaries: SavedSummary[] = [];
  let ids: string[] = [];
  for (const [n, runDir] of dirs.entries()) {
    summaries.push((await readRunFile(join(runDir, "summary.json"))) as SavedSummary);
    if (n === 0) ids = ((await readRunFile(join(runDir, "run.json"))) as { ids: string[] }).ids;
  }
  return { summaries, ids };
}

async function readRunFile(path: string): Promise<unknown> {
  const data = await readJson(path);
  checkRunFile(path, data);
  return data;
}

// repeats.json is a file on disk like any other: its names become paths.
function safeName(name: string): string {
  if (!/^r\d+$/.test(name)) throw new Error(`${REPEATS_FILE} lists an invalid run "${name}"`);
  return name;
}
