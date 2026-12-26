import { describe, expect, it } from "vitest";
import { replayTests } from "./test-history.js";

const event = (order: number, ...changed: string[]) => ({
  order,
  merged: true,
  changed,
  removed: [] as string[],
});
const warmup = [
  event(1, "src/cache.ts", "test/races.test.ts"),
  event(2, "a.spec.ts", "b.test.ts", "c.test.js"),
];

describe("test history replay", () => {
  it("predicts before observing the outcome and only votes on merged changes", () => {
    const target = event(3, "src/cache.ts", "test/races.test.ts");
    expect(replayTests([...warmup, target])).toMatchObject({
      scored: 1,
      newTestsOnly: 1,
      recent: 0,
      nameThenRecent: 0,
      nameThenHistory: 1,
      gained: 1,
    });
    const unseen = warmup.map((row) => ({ ...row, merged: false }));
    expect(replayTests([...unseen, target])).toMatchObject({ scored: 1, nameThenHistory: 0 });
    expect(
      replayTests([...unseen, target, event(4, "src/cache.ts", "test/races.test.ts")]),
    ).toMatchObject({ scored: 2, nameThenHistory: 1 });
  });

  it("forgets a removed path even if it reappears and records losses", () => {
    for (const path of ["src/cache.ts", "test/races.test.ts"]) {
      const rows = [
        event(1, "src/cache.ts", "test/races.test.ts"),
        { ...event(2), removed: [path] },
        event(3, path),
        event(4, "a.test.ts", "b.test.ts", "c.test.ts"),
        event(5, "src/cache.ts", "c.test.ts"),
      ];
      expect(replayTests(rows)).toMatchObject({ nameThenHistory: 1, lost: 0 });
      expect(replayTests(rows.filter((row) => row.order !== 2))).toMatchObject({
        nameThenHistory: 0,
        lost: 1,
      });
    }
  });

  it("retains a matching name ahead of weaker historical evidence", () => {
    const rows = [
      { ...event(1, "src/x.ts", "a.test.ts", "b.test.ts", "c.test.ts"), score: false },
      event(2, "test/x.test.ts"),
      event(3, "src/x.ts", "test/x.test.ts"),
    ];
    expect(replayTests(rows)).toMatchObject({
      scored: 1,
      newTestsOnly: 0,
      historyThenName: 0,
      nameThenHistory: 1,
    });
  });

  it("rejects repeated or backwards positions", () => {
    expect(() => replayTests([event(1), event(1)])).toThrow("order");
    expect(() => replayTests([event(2), event(1)])).toThrow("order");
  });
});
