// The recall-ceiling gate's comparison (scripts/ceiling-gate.mjs).

import { compareText } from "./text.mjs";

export const DEFAULT_BASELINE = "evals/ceiling-baseline.json";

/**
 * What `ocra-eval ceiling` writes (ceiling.json), as far as the gate reads it.
 * @typedef {object} Ceiling
 * @property {string[]} [classified] Measured golden cases, including those with no reach rows.
 * @property {string[]} [unclassified] Golden cases that failed or were unavailable.
 * @property {{ instances: number, references: number, byReach: { reachable: number } }} summary
 * @property {{ instance: string, claim?: string, optional?: boolean, reach: string }[]} reaches
 */

/**
 * The committed baseline: the summary counts and each reference's reach.
 * @typedef {object} Baseline
 * @property {number} instances
 * @property {number} references
 * @property {number} reachable
 * @property {Record<string, string>} reaches
 */

/**
 * @typedef {object} Comparison
 * @property {{ key: string, before: string, after: string }[]} changes
 * @property {string[]} problems
 * @property {boolean} improved
 */

// Keyed by claim id within its case (ADR-0036), so reordering or adding
// claims moves no other key. Optional claims are left out, as they are of
// the bound on recall.
/**
 * @param {Ceiling} ceiling
 * @returns {Baseline}
 */
export function baselineOf(ceiling) {
  if (ceiling.unclassified?.length) {
    throw new Error(`unclassified golden cases: ${ceiling.unclassified.join(", ")}`);
  }
  if (!Number.isSafeInteger(ceiling.summary.instances) || ceiling.summary.instances < 1) {
    throw new Error("no cases classified");
  }
  /** @type {Record<string, string>} */
  const reaches = {};
  for (const r of ceiling.reaches) {
    if (r.optional) continue;
    if (!r.claim) {
      throw new Error(
        `${r.instance}: a reach without a claim id; measure the golden cases with this ocra-eval (ceiling --dataset golden)`,
      );
    }
    const key = `${r.instance} ${r.claim}`;
    if (Object.hasOwn(reaches, key)) throw new Error(`duplicate claim: ${key}`);
    if (typeof r.reach !== "string" || !r.reach.trim()) {
      throw new Error(`${key}: expected a nonempty reach for this required claim`);
    }
    reaches[key] = r.reach;
  }
  const measured = Object.values(reaches);
  if (
    measured.length !== ceiling.summary.references ||
    measured.filter((reach) => reach === "reachable").length !== ceiling.summary.byReach.reachable
  ) {
    throw new Error("the ceiling summary does not match its required claims");
  }
  return {
    instances: ceiling.summary.instances,
    references: ceiling.summary.references,
    reachable: ceiling.summary.byReach.reachable,
    reaches: Object.fromEntries(Object.entries(reaches).sort(([a], [b]) => compareText(a, b))),
  };
}

/**
 * @param {Baseline} baseline
 * @param {Baseline} current
 * @returns {Comparison}
 */
export function compareCeiling(baseline, current) {
  /** @type {Comparison["changes"]} */
  const changes = [];
  const keys = new Set([...Object.keys(baseline.reaches), ...Object.keys(current.reaches)]);
  for (const key of [...keys].sort()) {
    const before = baseline.reaches[key] ?? "absent";
    const after = current.reaches[key] ?? "absent";
    if (before !== after) changes.push({ key, before, after });
  }
  /** @type {string[]} */
  const problems = [];
  if (current.instances < baseline.instances) {
    problems.push(
      `${current.instances} case(s) classified, the baseline has ${baseline.instances}: a case failed (see the log)`,
    );
  }
  if (current.reachable < baseline.reachable) {
    problems.push(`${current.reachable} reachable, the baseline has ${baseline.reachable}`);
  }
  for (const c of changes) {
    if (c.before === "reachable") problems.push(`no longer reachable: ${c.key} (${c.after})`);
  }
  return { changes, problems, improved: problems.length === 0 && changes.length > 0 };
}

/**
 * @param {Baseline} baseline
 * @param {Baseline} current
 * @param {Comparison} result
 */
export function renderComparison(baseline, current, result) {
  const lines = [
    `Reachable: ${current.reachable} of ${current.references} in ${current.instances} case(s); baseline ${baseline.reachable} of ${baseline.references} in ${baseline.instances}.`,
  ];
  if (result.changes.length > 0) {
    lines.push("", "| Reference | Baseline | Now |", "|---|---|---|");
    for (const c of result.changes) lines.push(`| ${c.key} | ${c.before} | ${c.after} |`);
  }
  if (result.problems.length > 0) {
    lines.push("", "Regressions:", ...result.problems.map((p) => `- ${p}`));
  } else if (result.improved) {
    lines.push(
      "",
      `Changed without a regression: record it with \`node scripts/ceiling-gate.mjs <ceiling.json> --write\`.`,
    );
  }
  return `${lines.join("\n")}\n`;
}
