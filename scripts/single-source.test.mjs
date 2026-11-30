import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./lib/sources.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// What has one declaration: a pattern that would declare it again, and the
// files that own it. cloud-contract repeats core's vocabulary because neither
// may depend on the other; the cli's contract test holds the two together.
const OWNED = [
  {
    concept: "the severities and their order (SEVERITIES, compareSeverity)",
    again: /\["critical", "warning", "suggestion"\]|\b(critical|suggestion): 0, warning: 1\b/,
    owners: ["packages/core/src/domain.ts", "packages/cloud-contract/src/vocabulary.ts"],
  },
];

describe("single source of truth", () => {
  for (const { concept, again, owners } of OWNED) {
    it(`declares ${concept} once`, () => {
      const copies = sourceFiles(root)
        .map((path) => ({ path, file: relative(root, path) }))
        .filter(({ file }) => !owners.includes(file) && file !== "scripts/single-source.test.mjs")
        .flatMap(({ path, file }) =>
          readFileSync(path, "utf8")
            .split("\n")
            .flatMap((line, i) => (again.test(line) ? [`${file}:${i + 1}`] : [])),
        );
      expect(copies).toEqual([]);
    });
  }
});
