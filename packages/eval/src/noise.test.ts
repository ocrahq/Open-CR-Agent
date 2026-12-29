import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "./cli.js";
import type { SavedSummary } from "./compare.js";
import { halves, noiseBaseline, renderNoise } from "./noise.js";

const run = (cases: Record<string, boolean[]>, casesHash = "h1"): SavedSummary =>
  ({
    info: {
      judge: "judge-1",
      selection: { dataset: "golden" },
      ocra: { version: "0.10.0", commit: "abc", maxAgentSteps: 30 },
    },
    summary: {
      costPerReviewedUsd: 1,
      instances: { reviewed: Object.keys(cases).length },
      golden: {
        counts: { unadjudicated: 0 },
        casesHash,
        cases: Object.fromEntries(
          Object.entries(cases).map(([id, found]) => [
            id,
            {
              expected: found.length,
              found: found.filter(Boolean).length,
              claims: found.map((f, k) => ({ id: `claim-${k + 1}`, concern: "c", found: f })),
            },
          ]),
        ),
      },
    },
  }) as unknown as SavedSummary;

const cases = (n: number, pattern: (i: number) => boolean[]) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`case-${i}`, pattern(i)]));

const options = { margin: 0.1, maxCostRatio: 1.25, resamples: 2000, seed: 1 };

describe("halves", () => {
  it("lists each split of the runs once, not its mirror", () => {
    expect(halves(4)).toEqual([
      [
        [0, 1],
        [2, 3],
      ],
      [
        [0, 2],
        [1, 3],
      ],
      [
        [0, 3],
        [1, 2],
      ],
    ]);
    expect(halves(6)).toHaveLength(10);
  });
});

describe("noiseBaseline", () => {
  it("refuses an odd number of runs or too few", () => {
    const one = run({ a: [true] });
    expect(noiseBaseline([one, one, one], options)).toHaveProperty("refused");
    expect(noiseBaseline([one, one], options)).toHaveProperty("refused");
    expect(noiseBaseline(Array(5).fill(one), options)).toHaveProperty("refused");
  });

  it("passes identical runs with no spread and a 1-point margin", () => {
    const same = run(cases(10, (i) => [i % 2 === 0, true]));
    const result = noiseBaseline([same, same, same, same], options);
    if ("refused" in result) throw new Error(result.refused);
    expect(result).toMatchObject({
      runs: 4,
      cases: 10,
      claims: 20,
      splits: 3,
      falseAlarms: 0,
      requiredMargin: 1,
      passed: true,
    });
    expect(result.recall.sd).toBe(0);
    expect(result.recall.mean).toBeCloseTo(0.75, 12);
  });

  it("keeps differences on common claims when the full runs have equal recall", () => {
    const hit = run({ a: [true], b: [false] });
    const miss = run({ a: [false], c: [true] });
    const result = noiseBaseline([hit, miss, miss, hit], options);
    if ("refused" in result) throw new Error(result.refused);
    expect(result.recall.values).toEqual([1, 0, 0, 1]);
    expect(result.recall.sd).toBeCloseTo(Math.sqrt(1 / 3), 12);
  });

  it("ignores optional hits even when a saved case total includes them", () => {
    const withOptional = (found: boolean) => {
      const saved = run({ a: [false] });
      const score = saved.summary.golden?.cases?.a;
      if (!score) throw new Error("missing case a");
      score.claims.push({ id: "extra", concern: "extra", optional: true, found });
      if (found) score.found += 1;
      return saved;
    };
    const hit = withOptional(true);
    const miss = withOptional(false);
    expect(noiseBaseline([hit, miss, hit, miss], options)).toMatchObject({
      cases: 1,
      claims: 1,
      recall: { values: [0, 0, 0, 0], mean: 0, sd: 0 },
    });
  });

  it("refuses a baseline when only clean cases are common to every run", () => {
    const a = run({ a: [true], clean: [] });
    const b = run({ b: [false], clean: [] });
    expect(noiseBaseline([a, b, a, b], options)).toEqual({
      refused: "no case with required claims is common to every run",
    });
  });

  it("finds the margin noisy runs need, larger than the spread of identical ones", () => {
    const flip = (k: number) =>
      run(cases(12, (i) => [(i + k) % 3 !== 0, (i * k) % 4 !== 1, i % 2 === 0]));
    const result = noiseBaseline([flip(1), flip(2), flip(3), flip(4), flip(5), flip(6)], options);
    if ("refused" in result) throw new Error(result.refused);
    expect(result.splits).toBe(10);
    expect(result.recall.sd).toBeGreaterThan(0);
    expect(result.requiredMargin).toBeGreaterThan(1);
    expect(result.requiredMargin).toBe(Math.floor(result.lowerBound.worst * 100) + 1);
    expect(result.lowerBound.median).toBeLessThanOrEqual(result.lowerBound.worst);
  });

  it("counts a split called worse as a false alarm", () => {
    const good = run(cases(10, () => [true, true]));
    const bad = run(cases(10, () => [false, false]));
    const result = noiseBaseline([good, good, bad, bad], options);
    if ("refused" in result) throw new Error(result.refused);
    expect(result.falseAlarms).toBeGreaterThan(0);
    expect(result.passed).toBe(false);
    expect(renderNoise("b", result)).toContain("**A/A check failed**");
  });

  it("refuses runs scored against different cases", () => {
    const a = run({ x: [true] }, "h1");
    const b = run({ x: [true] }, "h2");
    expect(noiseBaseline([a, a, b, b], options)).toEqual({
      refused: "the runs were scored against different golden cases or labels; rescore them",
    });
  });
});

describe("ocra-eval noise", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const repeated = (summaries: SavedSummary[]) => {
    const dir = mkdtempSync(join(tmpdir(), "ocra-noise-"));
    dirs.push(dir);
    const runDir = join(dir, "smoke-baseline");
    const names = summaries.map((_, n) => `r${n + 1}`);
    const ids = [...new Set(summaries.flatMap((s) => Object.keys(s.summary.golden?.cases ?? {})))];
    for (const [n, saved] of summaries.entries()) {
      mkdirSync(join(runDir, names[n] as string), { recursive: true });
      writeFileSync(join(runDir, names[n] as string, "summary.json"), JSON.stringify(saved));
      writeFileSync(join(runDir, names[n] as string, "run.json"), JSON.stringify({ ids }));
    }
    writeFileSync(
      join(runDir, "repeats.json"),
      JSON.stringify({ repeat: names.length, runs: names }),
    );
    return { dir, runDir };
  };

  const capture = () => {
    let text = "";
    return { write: (chunk: string) => (text += chunk), text: () => text };
  };

  it("registers a passing baseline once per label", async () => {
    const same = run(cases(6, () => [true, false]));
    const { dir, runDir } = repeated([same, same, same, same]);
    const registry = join(dir, "baselines.json");
    for (let i = 0; i < 2; i++) {
      const out = capture();
      const err = capture();
      expect(await main(["noise", runDir, "--register", registry], out, err), err.text()).toBe(0);
      expect(out.text()).toContain("**A/A check passed**");
    }
    const entries = JSON.parse(readFileSync(registry, "utf8"));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      label: "smoke-baseline",
      casesHash: "h1",
      ocraCommit: "abc",
      judge: "judge-1",
      runs: 4,
      claims: 12,
      recallMean: 0.5,
      requiredMargin: 1,
      aaPassed: true,
    });
  });

  it("reports and registers recall only over cases reviewed in every repeat", async () => {
    // The selection and number reviewed match, but different reviews failed.
    const shared = { a: [true], b: [false, false, false] };
    const first = run({ ...shared, c: [true] });
    const second = run({ ...shared, d: [false] });
    const { dir, runDir } = repeated([first, second, first, second]);
    const registry = join(dir, "baselines.json");
    const out = capture();
    const err = capture();
    expect(await main(["noise", runDir, "--register", registry], out, err), err.text()).toBe(0);
    const [entry] = JSON.parse(readFileSync(registry, "utf8"));
    expect(entry).toMatchObject({ cases: 2, claims: 4, recallMean: 0.25, recallSd: 0 });
    expect(out.text()).toContain("25.0%, 25.0%, 25.0%, 25.0%");
  });

  it("leaves the registry untouched when a bad denominator would give 200% recall", async () => {
    const bad = run({ a: [true, true] });
    const score = bad.summary.golden?.cases?.a;
    if (!score) throw new Error("missing case a");
    score.expected = 1;
    const { dir, runDir } = repeated([bad, bad, bad, bad]);
    const registry = join(dir, "baselines.json");
    const previous = '[{"label":"smoke-baseline","recallMean":0.5}]';
    writeFileSync(registry, previous);
    const out = capture();
    const code = await main(["noise", runDir, "--register", registry], out, capture());
    expect(out.text()).toContain("No baseline");
    expect(code).toBe(2);
    expect(readFileSync(registry, "utf8")).toBe(previous);
  });

  it("exits 2 without enough repeats", async () => {
    const same = run(cases(2, () => [true]));
    const { runDir } = repeated([same, same]);
    const out = capture();
    expect(await main(["noise", runDir], out, capture())).toBe(2);
    expect(out.text()).toContain("No baseline");
  });
});
