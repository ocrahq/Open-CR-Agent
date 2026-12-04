import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { CRB_CASES_FILE, loadCrb, toInstances } from "./crb.js";
import { benchmarkData } from "./crb-export.js";
import { scoreCrb } from "./crb-score.js";
import { finding, reviewed } from "./golden.fakes.js";
import type { SemanticJudge } from "./match.js";

const source = { repository: "o/bench", revision: "c".repeat(40), path: "golden" };
const crbCase = (id: string, comments: { comment: string; category: string }[]) => ({
  id,
  project: "sentry",
  repo: "o/r",
  prUrl: `https://github.com/o/r/pull/${id.length}`,
  title: `title of ${id}`,
  language: "Python",
  baseCommit: "a".repeat(40),
  headCommit: "b".repeat(40),
  changeLines: 10,
  comments: comments.map((c) => ({ ...c, severity: "High" })),
});

// A finding matches the golden comment its title names.
const byTitle: SemanticJudge = {
  sameIssue: async (reference, generated) => generated.startsWith(reference),
};

describe("the Code Review Bench cases", () => {
  it("pins the bench's 50 pull requests and 173 golden comments", async () => {
    const instances = await loadCrb(resolve(CRB_CASES_FILE));
    expect(instances).toHaveLength(50);
    expect(instances.reduce((sum, i) => sum + i.references.length, 0)).toBe(173);
    expect(new Set(instances.map((i) => i.id)).size).toBe(50);
    expect(instances.every((i) => i.references.every((r) => r.path === ""))).toBe(true);
  });

  it("refuses a case listed twice and a commit that is not a full id", () => {
    const one = crbCase("a-1", [{ comment: "x", category: "bug" }]);
    expect(() => toInstances({ source, cases: [one, one] })).toThrow(/listed twice/);
    expect(() =>
      toInstances({ source, cases: [{ ...one, baseCommit: "--upload-pack=x" }] }),
    ).toThrow();
  });

  it("is listed by the CLI", async () => {
    let text = "";
    const out = { write: (chunk: string) => (text += chunk) };
    expect(await main(["list", "--dataset", "crb"], out, out)).toBe(0);
    expect(text).toContain("50 PR(s), 21113 changed lines, 173 annotated issues");
  });
});

describe("scoreCrb", () => {
  const instances = toInstances({
    source,
    cases: [
      crbCase("a-1", [
        { comment: "lost update", category: "concurrency" },
        { comment: "slow loop", category: "perf" },
        { comment: "odd name", category: "style" },
      ]),
    ],
  });
  const results = [
    reviewed("a-1", [
      finding("1", { title: "lost update" }),
      finding("2", { title: "odd name" }),
      finding("3", { title: "something else" }),
    ]),
  ];

  it("counts a match outside the profile neither for nor against precision", async () => {
    const summary = await scoreCrb(instances, results, byTitle);
    expect(summary?.profiles.strict).toMatchObject({
      golden: 1,
      matched: 1,
      findings: 3,
      matchedExcluded: 1,
      precision: 0.5,
      recall: 1,
    });
    expect(summary?.profiles.core).toMatchObject({ golden: 2, matched: 1, matchedExcluded: 1 });
    expect(summary?.profiles.all).toMatchObject({ golden: 3, matched: 2, matchedExcluded: 0 });
    expect(summary?.profiles.all.precision).toBeCloseTo(2 / 3);
    // F2 = 5PR / (4P + R), with P = R = 2/3.
    expect(summary?.profiles.all.f2).toBeCloseTo(2 / 3);
    expect(summary?.profiles.core.f2).toBeCloseTo((5 * 0.5 * 0.5) / (4 * 0.5 + 0.5));
  });

  it("scores nothing without a reviewed bench case", async () => {
    expect(await scoreCrb(instances, [], byTitle)).toBeUndefined();
  });
});

describe("benchmarkData", () => {
  it("writes reviewed cases in the bench's own shape, one comment per finding", () => {
    const instances = toInstances({
      source,
      cases: [
        crbCase("a-1", [{ comment: "lost update", category: "concurrency" }]),
        crbCase("b-22", [{ comment: "x", category: "bug" }]),
      ],
    });
    const data = benchmarkData(
      instances,
      [reviewed("a-1", [finding("1", { title: "lost update", body: "two writers" })])],
      "2026-12-04T00:00:00.000Z",
    );
    expect(data).toEqual({
      "https://github.com/o/r/pull/3": {
        pr_title: "title of a-1",
        source_repo: "sentry",
        golden_comments: [{ comment: "lost update", severity: "High", category: "concurrency" }],
        reviews: [
          {
            tool: "ocra",
            pr_url: "https://github.com/o/r/pull/3",
            review_comments: [
              {
                path: "src/login.ts",
                line: 40,
                body: "lost update\n\ntwo writers",
                created_at: "2026-12-04T00:00:00.000Z",
              },
            ],
          },
        ],
      },
    });
  });
});

describe("scoring a Code Review Bench run", () => {
  it("writes the profiles and the bench's data file from a run directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ocra-crb-"));
    const info = {
      runId: "r",
      createdAt: "2026-12-04T00:00:00Z",
      selection: { dataset: "crb" },
      models: {},
      judge: "mock",
    };
    await writeFile(join(dir, "run.json"), JSON.stringify({ info, ids: ["grafana-90939"] }));
    await mkdir(join(dir, "instances"));
    const result = reviewed("grafana-90939", [
      finding("1", {
        title: "GetWebAssets implements an incomplete double-checked locking pattern",
        body: "The function first checks if the cache is populated using a read lock, acquires a write lock to populate it, and fails to re-check whether the cache was populated by another goroutine while waiting to acquire the write lock.",
      }),
    ]);
    await writeFile(join(dir, "instances", "grafana-90939.json"), JSON.stringify(result));
    let text = "";
    const out = { write: (chunk: string) => (text += chunk) };

    expect(await main(["score", dir, "--mock-judge"], out, out)).toBe(0);

    expect(text).toContain("# Code Review Bench run r");
    expect(text).toContain("| strict | 100.0% | 50.0% |");
    const data = JSON.parse(await readFile(join(dir, "benchmark_data.json"), "utf8"));
    expect(Object.keys(data)).toEqual(["https://github.com/grafana/grafana/pull/90939"]);
  });
});
