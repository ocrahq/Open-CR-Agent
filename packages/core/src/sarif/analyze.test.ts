import { describe, expect, it } from "vitest";
import type { FileDiff } from "../domain.js";
import {
  type ChangeAnalyzer,
  MAX_ANALYZED_FILE_BYTES,
  MAX_ANALYZED_FILES,
  runAnalyzers,
  type SourceFile,
} from "./analyze.js";
import { parseSarifLog } from "./schema.js";

const empty = parseSarifLog(
  JSON.stringify({ version: "2.1.0", runs: [{ tool: { driver: { name: "T" } }, results: [] }] }),
);

const diff = (path: string, over: Partial<FileDiff> = {}): FileDiff => ({
  oldPath: path,
  newPath: path,
  kind: "modified",
  isBinary: false,
  additions: 1,
  deletions: 0,
  hunks: [],
  patch: "",
  ...over,
});

function recording(): { analyzer: ChangeAnalyzer; given: SourceFile[][] } {
  const given: SourceFile[][] = [];
  return {
    given,
    analyzer: {
      name: "T",
      analyze: async (files) => {
        given.push([...files]);
        return empty;
      },
    },
  };
}

const reader = (files: Record<string, string>) => ({
  readFile: async (path: string) => files[path],
});

const never = new AbortController().signal;

describe("runAnalyzers", () => {
  it("gives an analyzer only files the review may read, as text at the head", async () => {
    const { analyzer, given } = recording();
    const ran = await runAnalyzers(
      [analyzer],
      [
        diff("a.ts"),
        diff("refused.ts"),
        diff("gone.ts", { kind: "deleted" }),
        diff("logo.png", { isBinary: true }),
      ],
      reader({ "a.ts": "a", "gone.ts": "x", "logo.png": "x" }),
      never,
    );
    expect(given).toEqual([[{ path: "a.ts", text: "a" }]]);
    expect(ran).toEqual({ logs: [empty], warnings: [] });
  });

  it("leaves out a file over the size limit and those past the file limit, and counts them", async () => {
    const { analyzer, given } = recording();
    const many = Array.from({ length: MAX_ANALYZED_FILES + 2 }, (_, i) => diff(`f${i}.ts`));
    const files = Object.fromEntries(many.map((d) => [d.newPath, "x"]));
    files["f0.ts"] = "x".repeat(MAX_ANALYZED_FILE_BYTES + 1);
    const ran = await runAnalyzers([analyzer], many, reader(files), never);
    expect(given[0]).toHaveLength(MAX_ANALYZED_FILES - 1);
    expect(ran.warnings).toEqual([
      "3 file(s) were not given to the analyzers: too large, or over the limit",
    ]);
  });

  it("starts no analyzer without a file to give it", async () => {
    const { analyzer, given } = recording();
    const ran = await runAnalyzers(
      [analyzer],
      [diff("a.ts", { kind: "deleted" })],
      reader({}),
      never,
    );
    expect(given).toEqual([]);
    expect(ran).toEqual({ logs: [], warnings: [] });
  });

  it("turns one analyzer's failure into a warning and still runs the next", async () => {
    const { analyzer, given } = recording();
    const failing: ChangeAnalyzer = {
      name: "Broken",
      analyze: async () => {
        throw new Error("exited with 2");
      },
    };
    const ran = await runAnalyzers(
      [failing, analyzer],
      [diff("a.ts")],
      reader({ "a.ts": "a" }),
      never,
    );
    expect(given).toHaveLength(1);
    expect(ran).toEqual({ logs: [empty], warnings: ["Broken did not run: exited with 2"] });
  });

  it("stops the run when it was cancelled while an analyzer ran", async () => {
    const stop = new AbortController();
    const cancelled: ChangeAnalyzer = {
      name: "T",
      analyze: async () => {
        stop.abort(new Error("cancelled"));
        throw new Error("killed");
      },
    };
    await expect(
      runAnalyzers([cancelled], [diff("a.ts")], reader({ "a.ts": "a" }), stop.signal),
    ).rejects.toThrow("cancelled");
  });
});
