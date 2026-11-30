import { describe, expect, it } from "vitest";
import { SOURCE } from "./fix.fakes.js";
import { buildFixPrompt } from "./prompt.js";

describe("the maintainers' fix instructions", () => {
  it("join the fixer's system prompt, which is unchanged without them", () => {
    const plain = buildFixPrompt("src/a.ts", [], SOURCE, "");
    expect(buildFixPrompt("src/a.ts", [], SOURCE, "", undefined)).toEqual(plain);
    expect(buildFixPrompt("src/a.ts", [], SOURCE, "", "\n")).toEqual(plain);
    const told = buildFixPrompt("src/a.ts", [], SOURCE, "", "Keep error messages in English.");
    expect(told.user).toBe(plain.user);
    expect(told.system.startsWith(plain.system)).toBe(true);
    expect(
      told.system.endsWith(
        "<ocra_fix_instructions>\nKeep error messages in English.\n</ocra_fix_instructions>",
      ),
    ).toBe(true);
  });
});
