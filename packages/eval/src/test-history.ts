import { posix } from "node:path";
import { compareText, isTestFile } from "@open-cr-agent/core/internal";
import { z } from "zod";

// One repository in first-parent order. Unmatched commits maintain the tree
// but contribute neither co-change votes nor scored predictions.
const paths = z.array(z.string().min(1).max(4096)).max(10000);
export const historySchema = z
  .array(
    z.object({
      order: z.number().int().nonnegative(),
      merged: z.boolean(),
      score: z.boolean().optional(),
      failedTests: paths.optional(),
      changed: paths,
      removed: paths,
    }),
  )
  .max(20000);

type Event = z.infer<typeof historySchema>[number];
const test = /\.(?:spec|test)\.[cm]?[jt]sx?$/i;
const source = (path: string) => /\.[cm]?[jt]sx?$/i.test(path) && !isTestFile(path);
const stem = (path: string) => posix.parse(path).name.replace(/\.(spec|test)$/i, "");

interface TestRecord {
  order: number;
  votes: Map<string, number>;
}

function predict(tests: Map<string, TestRecord>, sources: string[]) {
  const stems = new Set(sources.map(stem));
  const candidates = Array.from(tests, ([path, record]) => ({
    path,
    order: record.order,
    named: Number(stems.has(stem(path))),
    votes: sources.reduce((n, file) => n + (record.votes.get(file) ?? 0), 0),
  }));
  type Candidate = (typeof candidates)[number];
  const recent = (a: Candidate, b: Candidate) => b.order - a.order || compareText(a.path, b.path);
  const named = (a: Candidate, b: Candidate) => b.named - a.named || recent(a, b);
  const pick = (rank: typeof recent) =>
    candidates
      .sort(rank)
      .slice(0, 3)
      .map((c) => c.path);
  return {
    recent: pick(recent),
    nameThenRecent: pick(named),
    nameThenHistory: pick((a, b) => b.named - a.named || b.votes - a.votes || recent(a, b)),
    historyThenName: pick((a, b) => b.votes - a.votes || named(a, b)),
  };
}

function counters() {
  return {
    scored: 0,
    recent: 0,
    nameThenRecent: 0,
    historyThenName: 0,
    nameThenHistory: 0,
    gained: 0,
    lost: 0,
  };
}

function score(
  result: ReturnType<typeof counters>,
  tests: Map<string, TestRecord>,
  sources: string[],
  targets: Set<string>,
) {
  const picks = predict(tests, sources);
  const hit = (files: string[]) => Number(files.some((path) => targets.has(path)));
  const baseline = hit(picks.nameThenRecent);
  const history = hit(picks.nameThenHistory);
  result.scored++;
  result.recent += hit(picks.recent);
  result.nameThenRecent += baseline;
  result.historyThenName += hit(picks.historyThenName);
  result.nameThenHistory += history;
  if (history > baseline) result.gained++;
  if (history < baseline) result.lost++;
}

export function replayTests(events: readonly Event[]) {
  const tests = new Map<string, TestRecord>();
  let previous = -1;
  const result = { merged: 0, withSource: 0, newTestsOnly: 0, ...counters() };
  const failures = counters();
  let probes = 0;
  for (const event of events) {
    if (event.order <= previous) throw new Error("Expected strictly increasing history order");
    previous = event.order;
    const changed = [...new Set(event.changed)];
    const sources = changed.filter(source);
    const touched = changed.filter((path) => test.test(path));
    // Bound the cross product on bulk edits. They still update the file inventory.
    const small = sources.length > 0 && changed.length + event.removed.length <= 30;
    // A failed head branches off this state. Its files and labels must
    // never enter the next revision, even if the trial deletes a test.
    if (event.failedTests !== undefined) {
      const excluded = new Set([...changed, ...event.removed]);
      const targets = new Set(event.failedTests);
      if (
        event.merged ||
        event.score === false ||
        !targets.size ||
        event.failedTests.some((path) => excluded.has(path) || !tests.has(path))
      ) {
        throw new Error("Invalid CI probe: expected unmodified tests from the preceding tree");
      }
      probes++;
      if (small) {
        const pool = new Map([...tests].filter(([path]) => !excluded.has(path)));
        score(failures, pool, sources, targets);
      }
      continue;
    }
    const eligible = event.merged && small;
    if (event.merged) result.merged++;
    if (eligible && event.score !== false) {
      result.withSource++;
      if (touched.some((path) => tests.has(path))) {
        score(result, tests, sources, new Set(touched));
      } else if (touched.length) result.newTestsOnly++;
    }
    // Reveal the outcome only after predicting. Deletion ends a path's lifetime.
    for (const path of event.removed) {
      tests.delete(path);
      if (source(path)) for (const record of tests.values()) record.votes.delete(path);
    }
    for (const path of touched) {
      const votes = tests.get(path)?.votes ?? new Map<string, number>();
      if (eligible) for (const file of sources) votes.set(file, (votes.get(file) ?? 0) + 1);
      tests.set(path, { order: event.order, votes });
    }
  }
  return { ...result, ...(probes ? { failures: { probes, ...failures } } : {}) };
}
