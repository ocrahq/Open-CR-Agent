import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** @param {string} path */
const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * @param {string[]} lines
 * @param {string[]} other
 */
function onlyIn(lines, other) {
  const seen = new Set(other);
  return lines.filter((line) => !seen.has(line));
}

// ADR-0083 keeps two copies of the loopback tool server: the CLI runs Codex
// without the optional OpenCode package, and core has no MCP dependency. They
// may differ only in where the version comes from and how the token is handed over.
describe("the two loopback tool servers", () => {
  const codex = read("packages/cli/src/runtimes/codex/tool-server.ts");
  const opencode = read("packages/runtime-opencode/src/tool-server.ts");

  it("differ only in the version's source and the token's form", () => {
    expect(onlyIn(codex, opencode)).toEqual([
      'import { VERSION } from "../../version.js";',
      "// Codex reads the bearer token from an environment variable it is named",
      "// (exec-args.ts), so the runtime hands over the token rather than a header.",
      "token: string;",
      "token,",
    ]);
    expect(onlyIn(opencode, codex)).toEqual([
      'import { createRequire } from "node:module";',
      "// src/ and dist/ both sit one level below the package root.",
      'const VERSION: string = createRequire(import.meta.url)("../package.json").version;',
      "headers: Record<string, string>;",
      "headers: { Authorization: `Bearer $".concat("{token}` },"),
    ]);
  });
});
