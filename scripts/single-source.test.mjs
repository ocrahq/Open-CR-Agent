import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./lib/sources.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// What has one declaration: a pattern that would declare it again, the files
// that own it and, for a rule of the packages only, where it holds. cloud-contract repeats core's vocabulary because neither
// may depend on the other; the cli's contract test holds the two together.
const OWNED = [
  {
    concept: "the severities and their order (SEVERITIES, compareSeverity)",
    again: /\["critical", "warning", "suggestion"\]|\b(critical|suggestion): 0, warning: 1\b/,
    owners: ["packages/core/src/domain.ts", "packages/cloud-contract/src/vocabulary.ts"],
  },
  {
    // localeCompare with a named locale and options is a different order, and allowed.
    concept: "the order of text (compareText)",
    again: /\.localeCompare\([^,]*\)(?!,)|\? -1 : .*\? 1 : 0/,
    owners: ["packages/core/src/text.ts", "scripts/lib/text.mjs"],
  },
  {
    concept: "what git sees of ocra's environment (vcs-local's git.ts)",
    again: /\bprocess\.env\b/,
    owners: ["packages/vcs-local/src/git.ts"],
    within: "packages/vcs-local/",
  },
  {
    // ocra-build.ts reads ocra's own checkout, not a benchmark clone.
    concept: "git in a benchmark clone (eval's git and tryGit)",
    again: /\bexec\(\s*"git"/,
    owners: ["packages/eval/src/git.ts", "packages/eval/src/ocra-build.ts"],
    within: "packages/eval/",
  },
  {
    concept: "a usage of nothing and the sum of two (emptyUsage, addUsage)",
    again:
      /inputTokens: 0,\s*outputTokens: 0,\s*reasoningTokens: 0|inputTokens: \w+\.inputTokens \+ \w+(\.\w+)*\.inputTokens/,
    owners: ["packages/core/src/agent/usage.ts"],
    within: "packages/",
  },
  {
    concept: "where a Markdown code fence runs and what a heading is (markdownLines)",
    again: /\(```\|~~~\)/,
    owners: ["packages/core/src/docs/markdown.ts"],
    within: "packages/",
  },
  {
    // A parse that reports why the text is not JSON keeps its own try.
    concept: "JSON or undefined (parseJson)",
    again: /try \{\s*(?:return |\w+ = )JSON\.parse\(\w+\);\s*\} catch \{/,
    owners: ["packages/core/src/json.ts"],
    within: "packages/",
  },
  {
    concept: "cutting text to a length (clip)",
    again: /\.slice\(0, [^)]*\)\}…`/,
    owners: ["packages/core/src/text.ts"],
  },
  {
    concept: "a sum, a mean and a share of nothing in eval (sum, mean, ratio)",
    again: /reduce\(\((\w+), (\w+)\) => \1 \+ \2, 0\)|=== 0 \? 0 : [^;\n]*\//,
    owners: ["packages/eval/src/stats.ts"],
    within: "packages/eval/",
  },
  {
    concept: "whitespace as single spaces (squeeze)",
    again: /\.replace\(\/\\s\+\/g, " "\)/,
    owners: ["packages/core/src/text.ts"],
    within: "packages/",
  },
  {
    concept: "what a token is estimated as (CHARS_PER_TOKEN, estimateTokens)",
    again: /CHARS_PER_TOKEN = |\.length \/ 4\b/,
    owners: ["packages/core/src/tokens.ts"],
    within: "packages/",
  },
  {
    concept: "the CLI's argument parsing and what it says of a refused argument (parseArgs)",
    again: /\bparseArgs\b[^;]*from "node:util"/,
    owners: ["packages/cli/src/io/parse-args.ts"],
    within: "packages/cli/",
  },
];

describe("single source of truth", () => {
  for (const { concept, again, owners, within = "" } of OWNED) {
    it(`declares ${concept} once`, () => {
      const copies = sourceFiles(root)
        .map((path) => ({ path, file: relative(root, path) }))
        .filter(({ file }) => file.startsWith(within) && !owners.includes(file))
        .flatMap(({ path, file }) => {
          const text = readFileSync(path, "utf8");
          return [...text.matchAll(new RegExp(again, "g"))].map(
            (match) => `${file}:${text.slice(0, match.index).split("\n").length}`,
          );
        });
      expect(copies).toEqual([]);
    });
  }
});
