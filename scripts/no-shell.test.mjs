import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./lib/sources.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// A shell option other than false, and exec and execSync, which always start a shell.
const SHELL = [
  /\bshell:(?!\s*false\b)/,
  /\bexecSync\(/,
  /\{[^}]*\bexec\b[^}]*\} from "node:child_process"/,
];

// AGENTS.md: child processes start with an argument array, never a shell,
// which would read quoting and metacharacters (&, ^, |) in an argument.
describe("child processes", () => {
  it("never start through a shell", () => {
    const shells = sourceFiles(root).flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          SHELL.some((pattern) => pattern.test(line)) ? [`${relative(root, path)}:${i + 1}`] : [],
        ),
    );
    expect(shells).toEqual([]);
  });
});
