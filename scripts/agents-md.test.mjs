import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const root = new URL("../", import.meta.url);

it("keeps default agent context within the evaluated byte budget", () => {
  expect(readFileSync(new URL("AGENTS.md", root)).byteLength).toBeLessThanOrEqual(295);
  expect(readFileSync(new URL("CLAUDE.md", root), "utf8").trim()).toBe("@AGENTS.md");
});

it("preserves the operations agreement mirrored by ocra-cloud and ocra-site", () => {
  const guide = readFileSync(new URL("CONTRIBUTING.md", root), "utf8");
  const section = guide.match(/^## Working with agents\n[\s\S]*?(?=^## |^<!-- |(?![\s\S]))/m)?.[0];
  expect(section).toBeDefined();
  expect(
    createHash("sha256")
      .update(section?.trim() ?? "")
      .digest("hex"),
  ).toBe("a0cb9987ca1c3ccfd149af2cd93d64ba43a3a8801461ad23c30551eb1978d01c");
});
