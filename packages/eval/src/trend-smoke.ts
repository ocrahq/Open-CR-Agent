import { reportOutputSchema } from "@open-cr-agent/core";
import { formatValue } from "./compare.js";
import { catalogSchema, opencodeSchema } from "./ran-on.js";
import { concernCell, type Trend, type TrendRun } from "./trend.js";

// The regular trend warns when setups differ. If every run is old enough,
// the same fields can be missing from all of them without a warning.
function checkSetup(run: TrendRun): void {
  const judge = run.judge?.trim();
  if (!judge || judge === "mock" || judge.startsWith("mock (")) {
    throw new Error(`${run.runId} needs scores from a recorded, non-mock judge`);
  }
  if (!run.casesHash?.trim()) throw new Error(`${run.runId} has no golden cases hash`);
  const p = run.provenance;
  if (!p) throw new Error(`${run.runId} has no provenance`);
  const build = p.ocra?.[0];
  const runtime = p.runtime?.[0];
  const agents = p.agents?.[0];
  const report = reportOutputSchema.shape.provenance.unwrap().shape;
  if (
    !build?.version.trim() ||
    !runtime?.trim() ||
    !agents ||
    Object.keys(agents).length === 0 ||
    !report.agents.safeParse(agents).success ||
    !p.ocraVersion[0]?.trim() ||
    !p.promptHash[0]?.trim() ||
    !p.configHash[0]?.trim() ||
    !report.sampling.safeParse(p.sampling[0]).success
  ) {
    throw new Error(
      `${run.runId} needs complete review provenance (build, runtime, agents, prompts, configuration and sampling)`,
    );
  }
  if (runtime === "opencode") {
    const install = opencodeSchema.safeParse(p.opencode?.[0]).data;
    const catalog = catalogSchema.safeParse(p.catalog?.[0]).data;
    // catalogEntries can read a file yet match no model. It may also
    // legitimately omit a fallback or pick no fields from a matching entry.
    const entries = Object.keys(catalog ?? {});
    const models = new Set(Object.values(agents).flatMap((a) => a.models ?? []));
    if (
      !install ||
      !(install.version || install.bin) ||
      Object.values(install).some((value) => !value.trim()) ||
      entries.length === 0 ||
      entries.some((model) => !model.trim() || !models.has(model))
    ) {
      throw new Error(
        `${run.runId} needs the OpenCode install and catalog recorded at review time`,
      );
    }
  }
  if (build.version !== p.ocraVersion[0] || (run.commit && run.commit !== build.commit)) {
    throw new Error(`${run.runId} records a different build from the one that reviewed it`);
  }
}

// Trend normally reports any claim a run scored. Here every shared case
// must have the same claims, each once, with the same required/optional
// status. Otherwise a hit rate can hide a smaller denominator.
function checkClaims(series: Trend["series"][number]): void {
  for (const id of series.common) {
    const first = new Map(series.runs[0]?.cases?.[id]?.claims.map((c) => [c.id, c]));
    for (const run of series.runs) {
      const score = run.cases?.[id];
      const claims = score?.claims ?? [];
      if (
        claims.some((c) => !c.id?.trim()) ||
        new Set(claims.map((c) => c.id)).size !== claims.length
      ) {
        throw new Error(`${run.runId} has missing or duplicate claim ids in ${id}, rescore it`);
      }
      const required = claims.filter((c) => !c.optional);
      if (
        score?.expected !== required.length ||
        score.found !== required.filter((c) => c.found).length ||
        claims.length !== first.size ||
        claims.some((c) => {
          const original = first.get(c.id);
          return (
            typeof c.found !== "boolean" ||
            (c.optional !== undefined && typeof c.optional !== "boolean") ||
            !original ||
            c.optional !== original.optional ||
            c.concern !== original.concern
          );
        })
      ) {
        throw new Error(`${run.runId} has inconsistent claim scores in ${id}, rescore the series`);
      }
    }
  }
}

export function renderSmokeCandidates(trend: Trend): string {
  const [series] = trend.series;
  if (!series || trend.series.length !== 1) {
    throw new Error("--smoke-candidates needs one baseline series, select it with --series <name>");
  }
  if (trend.warnings.length) {
    throw new Error(
      `Cannot shortlist smoke candidates from these runs.\n${trend.warnings.join("\n")}`,
    );
  }
  for (const run of series.runs) checkSetup(run);
  checkClaims(series);
  const required = trend.claims.filter((c) => !c.optional);
  const candidates = required.filter(({ stability }) => {
    const rate = stability.hits / stability.runs;
    return rate >= 0.3 && rate <= 0.7;
  });
  const lines = [
    `# Smoke candidates for ${series.name}`,
    "",
    `Across ${series.runs.length} run(s), ${series.common.length} of ${series.seen.length} case(s) were reviewed every time.`,
    "",
  ];
  if (series.common.length === 0) {
    lines.push("No case was reviewed by every run. Choose runs with overlapping cases.");
  } else if (series.runs.length === 1) {
    lines.push("One run can only give a hit rate of 0% or 100%. Use repeated runs of this setup.");
  } else if (!candidates.length) {
    lines.push("No required claim in the common cases had a hit rate from 30% to 70%.");
  } else {
    lines.push(
      `${candidates.length} of ${required.length} required claims were found in 30% to 70% of runs, inclusive.`,
      "Review whole cases before changing tiers.",
      "",
      "| Claim | Concern | Hits/runs | Hit rate |",
      "|---|---|---|---|",
      ...candidates.map(
        ({ id, concern, stability: { hits, runs } }) =>
          `| ${id} | ${concernCell(concern)} | ${hits}/${runs} | ${formatValue(hits / runs, true)} |`,
      ),
    );
  }
  return `${lines.join("\n")}\n`;
}
