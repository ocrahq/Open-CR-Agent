import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { base, expectLogin, reviewed } from "./golden.fakes.js";
import { loadRuns } from "./repeat.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function save(dir: string, file: string, value: unknown) {
  await writeFile(join(dir, file), JSON.stringify(value));
}

async function fixture(names = ["r1", "r2"], repeat = names.length) {
  const dir = await mkdtemp(join(tmpdir(), "ocra-rescore-repeats-"));
  dirs.push(dir);
  const cases = join(dir, "cases");
  await mkdir(cases);
  await save(cases, "login.json", { ...base, id: "login", expect: [expectLogin] });
  await save(dir, "repeats.json", { repeat, runs: names });
  for (const runId of ["r1", "r2", "r3"]) {
    const run = join(dir, runId);
    await mkdir(join(run, "instances"), { recursive: true });
    const info = {
      runId,
      createdAt: "2026-10-04T00:00:00Z",
      selection: { dataset: "golden", goldenDir: cases },
      models: {},
      judge: "mock",
    };
    await save(run, "run.json", { info, ids: ["login"] });
    await writeFile(join(run, "summary.json"), "previous");
  }
  return dir;
}

async function rescore(dir: string) {
  let text = "";
  const out = { write: (s: string) => (text += s) };
  const code = await main(["score", dir, "--mock-judge"], out, out);
  return { code, text };
}

describe("saved repetitions", () => {
  it("re-scores just the named repetitions, in order, even with a missing result", async () => {
    const dir = await fixture(["r3", "r1"]);
    await save(dir, "r3/instances/login.json", reviewed("login", []));
    expect((await rescore(dir)).code).toBe(0);
    const { summaries } = await loadRuns(dir);
    expect(summaries.map((s) => s.info?.runId)).toEqual(["r3", "r1"]);
    expect(summaries.map((s) => s.summary.instances.reviewed)).toEqual([1, 0]);
    expect(await readFile(join(dir, "r2/summary.json"), "utf8")).toBe("previous");
  });

  it.each([
    { names: ["r1", "r1"], count: 2 },
    { names: ["r1", "r2"], count: 4 },
    { names: [], count: 0 },
    { names: ["r1", "../other"], count: 2 },
  ])(
    "rejects a malformed repeat list before writing: $names ($count)",
    async ({ names, count }) => {
      const dir = await fixture(names, count);
      await expect(loadRuns(dir)).rejects.toThrow(/repeats.json/);
      const result = await rescore(dir);
      expect(result.code).toBe(2);
      expect(result.text).toContain("repeats.json");
      expect(await readFile(join(dir, "r1/summary.json"), "utf8")).toBe("previous");
    },
  );

  it("still accepts an older index with only the run names", async () => {
    const dir = await fixture();
    await save(dir, "repeats.json", { runs: ["r1", "r3"] });
    expect((await rescore(dir)).code).toBe(0);
    const { summaries } = await loadRuns(dir);
    expect(summaries.map((s) => s.info?.runId)).toEqual(["r1", "r3"]);
  });

  it("checks later selections before writing any summary", async () => {
    const dir = await fixture();
    const path = join(dir, "r2/run.json");
    const saved = JSON.parse(await readFile(path, "utf8"));
    await save(dir, "r2/run.json", { ...saved, ids: ["retired"] });
    const result = await rescore(dir);
    expect(result.code).toBe(2);
    expect(result.text).toContain("retired");
    expect(await readFile(join(dir, "r1/summary.json"), "utf8")).toBe("previous");
  });

  it("rejects an instance result belonging to a different case before scoring", async () => {
    const dir = await fixture();
    await save(dir, "r2/instances/login.json", reviewed("another-case", []));
    const result = await rescore(dir);
    expect(result.code).toBe(2);
    expect(result.text).toContain("login.json");
    expect(result.text).toContain("another-case");
    expect(await readFile(join(dir, "r1/summary.json"), "utf8")).toBe("previous");
  });
});
