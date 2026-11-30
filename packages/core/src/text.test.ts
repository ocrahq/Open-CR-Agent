import { describe, expect, it } from "vitest";
import { clip, compareText } from "./text.js";

describe("compareText", () => {
  it("orders by code unit, whatever the locale", () => {
    expect(["b", "a", "B", "_", "ä"].sort(compareText)).toEqual(["B", "_", "a", "b", "ä"]);
    expect(compareText("a", "a")).toBe(0);
  });
});

describe("clip", () => {
  it("keeps a text within the cap", () => {
    expect(clip("abc", 3)).toBe("abc");
  });

  it("cuts to the cap, ellipsis included", () => {
    expect(clip("abcdef", 4)).toBe("abc…");
    expect(clip("abc", 0)).toBe("…");
  });

  it("does not leave half a surrogate pair", () => {
    expect(clip("ab😀cd", 4)).toBe("ab…");
    expect(clip("ab😀cd", 5)).toBe("ab😀…");
  });
});
