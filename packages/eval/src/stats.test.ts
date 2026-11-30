import { describe, expect, it } from "vitest";
import { mean, ratio, sum } from "./stats.js";

describe("stats", () => {
  it("sums and averages", () => {
    expect(sum([1, 2, 3])).toBe(6);
    expect(sum([])).toBe(0);
    expect(mean([1, 2, 6])).toBe(3);
    expect(mean([])).toBeNaN();
  });

  it("counts a share of nothing as 0", () => {
    expect(ratio(1, 4)).toBe(0.25);
    expect(ratio(3, 0)).toBe(0);
  });
});
