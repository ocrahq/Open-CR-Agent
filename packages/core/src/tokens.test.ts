import { describe, expect, it } from "vitest";
import { CHARS_PER_TOKEN, estimateTokens } from "./tokens.js";

describe("estimateTokens", () => {
  it("rounds a text or a length up to whole tokens", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("a")).toBe(1);
    expect(estimateTokens("a".repeat(CHARS_PER_TOKEN + 1))).toBe(2);
    expect(estimateTokens(CHARS_PER_TOKEN * 3)).toBe(3);
  });
});
