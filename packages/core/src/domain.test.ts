import { describe, expect, it } from "vitest";
import { compareSeverity, SEVERITIES, severityAtLeast } from "./domain.js";

describe("severity order", () => {
  it("sorts the more severe first", () => {
    expect((["suggestion", "critical", "warning"] as const).toSorted(compareSeverity)).toEqual(
      SEVERITIES,
    );
  });

  it("holds a severity to a floor", () => {
    expect(severityAtLeast("critical", "warning")).toBe(true);
    expect(severityAtLeast("warning", "warning")).toBe(true);
    expect(severityAtLeast("suggestion", "warning")).toBe(false);
  });
});
