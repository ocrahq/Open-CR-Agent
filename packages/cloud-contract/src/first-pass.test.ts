import { expect, it } from "vitest";
import { sharedTestEvidenceSchema } from "./test-evidence.js";

it("only attaches a queue position to an unambiguous structural suggestion", () => {
  const firstPass = { index: 0, from: 2, tasks: 2, confirmations: 2 };
  const e = {
    version: 1,
    baseSha: "a".repeat(40),
    historyDepth: 5,
    firstPass,
    suggestions: [{ path: "a.test.ts", via: ["a.ts"] }],
  };
  expect(sharedTestEvidenceSchema.safeParse(e).success).toBe(true);
  for (const slots of [1, 2])
    expect(
      sharedTestEvidenceSchema.parse({ ...e, firstPass: { ...firstPass, slots } }).firstPass?.slots,
    ).toBe(slots);
  for (const edit of [
    { slots: 0 },
    { slots: 3 },
    { slots: 1.5 },
    { from: 3 },
    { index: 1 },
    { confirmations: 1 },
  ])
    expect(
      sharedTestEvidenceSchema.safeParse({ ...e, firstPass: { ...firstPass, ...edit } }).success,
    ).toBe(false);
  const history = { source: "b.ts", commits: 1, lastSharedAgo: 0 };
  for (const via of [undefined, ["a.ts"]])
    expect(
      sharedTestEvidenceSchema.safeParse({
        ...e,
        suggestions: [{ path: "a.test.ts", via, history }],
      }).success,
    ).toBe(false);
});
