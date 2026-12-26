import { posix } from "node:path";
import { isTestFile } from "../review/reviewers/scopes.js";
import { compareText } from "../text.js";
export const testPattern = /\.(?:spec|test)\.[cm]?[jt]sx?$/i;
export const sourcePath = (path: string) => /\.[cm]?[jt]sx?$/i.test(path) && !isTestFile(path);
const stem = (path: string) => posix.parse(path).name.replace(/\.(spec|test)$/i, "");

export interface TestRecord {
  order: number;
  votes: Map<string, number>;
  last: Map<string, number>;
}

export function predictTests(tests: Map<string, TestRecord>, sources: string[]) {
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

export function observeTests(
  tests: Map<string, TestRecord>,
  event: { order: number; removed: readonly string[] },
  touched: string[],
  sources: string[],
  eligible: boolean,
) {
  for (const path of event.removed) {
    tests.delete(path);
    if (sourcePath(path))
      for (const record of tests.values()) {
        record.votes.delete(path);
        record.last.delete(path);
      }
  }
  for (const path of touched) {
    const votes = tests.get(path)?.votes ?? new Map<string, number>();
    const last = tests.get(path)?.last ?? new Map<string, number>();
    if (eligible)
      for (const file of sources) {
        votes.set(file, (votes.get(file) ?? 0) + 1);
        last.set(file, event.order);
      }
    tests.set(path, { order: event.order, votes, last });
  }
}
