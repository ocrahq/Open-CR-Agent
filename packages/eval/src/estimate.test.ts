import { describe, expect, it } from "vitest";
import { estimateRun, parsePrice, renderEstimate } from "./estimate.js";

describe("estimateRun", () => {
  const planned = [
    { id: "a", tasks: 3, promptTokens: 400_000 },
    { id: "b", tasks: 1, promptTokens: 100_000 },
  ];

  it("prices the first prompts of every repeat at each model, times the multiplier", () => {
    const estimate = estimateRun(["a", "b", "gone"], planned, {
      repeat: 2,
      multiplier: 3,
      prices: [
        { model: "small", inputUsd: 1 },
        { model: "large", inputUsd: 5 },
      ],
    });
    expect(estimate).toMatchObject({
      cases: 2,
      unplanned: ["gone"],
      reviews: 4,
      tasks: 8,
      promptTokens: 1_000_000,
    });
    expect(estimate.models).toEqual([
      { model: "small", inputUsd: 1, floorUsd: 1, estimateUsd: 3, perReviewUsd: 0.75 },
      { model: "large", inputUsd: 5, floorUsd: 5, estimateUsd: 15, perReviewUsd: 3.75 },
    ]);
  });

  it("says what was left out and asks for a price when none is given", () => {
    const text = renderEstimate(
      "e",
      "golden (tier full)",
      estimateRun(["a", "gone"], planned.slice(0, 1), { repeat: 1, multiplier: 3, prices: [] }),
    );
    expect(text).toContain("1 case(s) of golden (tier full), 1 time(s): 1 review(s)");
    expect(text).toContain("Left out, with no plan: gone.");
    expect(text).toContain("pass --price");
  });
});

describe("parsePrice", () => {
  it("reads a model id that holds its own equals sign or slash", () => {
    expect(parsePrice("anthropic/claude=x=3.5")).toEqual({
      model: "anthropic/claude=x",
      inputUsd: 3.5,
    });
  });

  it.each(["claude", "=3", "claude=", "claude=cheap", "claude=-1"])("refuses %s", (text) => {
    expect(() => parsePrice(text)).toThrow(/--price takes/);
  });
});
