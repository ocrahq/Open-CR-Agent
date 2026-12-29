import { buildTrend, renderTrend } from "../trend.js";
import { loadTrendRuns } from "../trend-load.js";
import { renderSmokeCandidates } from "../trend-smoke.js";
import { type Output, parse } from "./options.js";

export async function trend(argv: string[], out: Output, err: Output): Promise<number> {
  const { values, positionals } = parse(argv, "trend");
  const [dir] = positionals;
  if (!dir) throw new Error("trend needs a directory of runs");
  const { runs, notes } = await loadTrendRuns(dir);
  const warn = (note: string) => err.write(`[ocra-eval] ${note}\n`);
  for (const note of notes) warn(`skipped ${note}`);
  const only = values.series?.split(",").map((s) => s.trim());
  const smoke = values["smoke-candidates"];
  const result = buildTrend(runs, only, smoke ? warn : undefined);
  if (result.series.length === 0) {
    throw new Error(`no golden runs under ${dir}${only ? ` in series ${only.join(", ")}` : ""}`);
  }
  out.write(smoke ? renderSmokeCandidates(result) : renderTrend(result));
  return 0;
}
