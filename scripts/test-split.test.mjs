import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { filesUnderSources } from "./lib/sources.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// The test files of the unit project (vitest.config.ts).
function unitTests() {
  return filesUnderSources(
    root,
    (file) => /\.test\.(ts|mjs)$/.test(file) && !/\.e2e\.test\./.test(file),
  );
}

// Keep process startup out of the fast unit-test loop.
describe("unit tests", () => {
  it("start no child process", () => {
    const spawning = unitTests()
      .filter((path) =>
        /^import\s[^;]*?\bfrom\s+"node:child_process"/m.test(readFileSync(path, "utf8")),
      )
      .map((path) => relative(root, path));
    expect(spawning).toEqual([]);
  });
});
