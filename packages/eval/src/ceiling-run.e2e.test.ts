import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchRepo } from "@open-cr-agent/test-support";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { measureCeiling } from "./ceiling-run.js";
import { main } from "./cli.js";
import { base as fixture } from "./golden.fakes.js";
import type { Instance } from "./instance.js";
import { defaultOcraCommand } from "./reviewer.js";

// This test runs the real CLI as a black box, so it needs the build; tsc -b
// is incremental, so after a build it only checks that dist/ is current.
beforeAll(() => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-b"], {
    cwd: root,
  });
}, 120_000);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("measureCeiling", () => {
  it("refuses a partial golden ceiling even when the missing case has no required claims", async () => {
    const repo = scratchRepo({ prefix: "ocra-ceiling-" });
    dirs.push(repo.dir);
    const base = repo.commit("before", { "app.ts": "export const a = 1;\n" });
    const head = repo.commit("after", { "app.ts": "export const a = 2;\n" });
    const cache = join(repo.dir, "cache");
    const cases = join(repo.dir, "cases");
    mkdirSync(cases);
    // Only the synthetic local clone is used, with both commits already present.
    repo.git("clone", "-q", "--local", repo.dir, join(cache, "o__r"));
    const data = { ...fixture, base, head };
    const save = (id: string, fields: object) =>
      writeFileSync(join(cases, `${id}.json`), JSON.stringify({ ...data, id, ...fields }));
    save("ok", { clean: true });
    save("bad", { forbid: [{ file: "untouched.ts", lines: [1, 1], reason: "absent" }] });
    const output: string[] = [];
    const stream = { write: (line: string) => output.push(line) };
    const run = (ids: string) =>
      main(
        [
          "ceiling",
          "--dataset",
          "golden",
          "--golden-dir",
          cases,
          "--repos-dir",
          cache,
          "--out",
          repo.dir,
          "--ids",
          ids,
        ],
        stream,
        stream,
      );
    const report = () =>
      JSON.parse(readFileSync(join(repo.dir, "ceiling", "ceiling.json"), "utf8"));
    expect(await run("ok,bad")).toBe(2);
    expect(report()).toMatchObject({
      summary: { instances: 1 },
      classified: ["ok"],
      unclassified: ["bad"],
    });
    expect(output.join("")).toContain("untouched.ts");
    expect(readFileSync(join(repo.dir, "ceiling", "ceiling.md"), "utf8")).toContain("Incomplete");
    expect(await run("typo")).toBe(2);
    expect(report().summary.instances).toBe(0);
    expect(await run("ok")).toBe(0);
    expect(report().classified).toEqual(["ok"]);
    expect(report()).not.toHaveProperty("unclassified");
  }, 60_000);

  it("classifies a PR's annotations with the real CLI and no model", async () => {
    const { dir, git } = scratchRepo({ prefix: "ocra-ceiling-" });
    dirs.push(dir);
    writeFileSync(join(dir, "app.ts"), "export const a = 1;\n");
    // Benchmark repositories are third-party code: a plugin in their config
    // must never run on the maintainer's machine.
    const marker = join(dir, "..", `${basename(dir)}-plugin-ran`);
    dirs.push(marker);
    mkdirSync(join(dir, ".ocra"));
    writeFileSync(
      join(dir, ".ocra", "evil.mjs"),
      `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "x"); export default { name: "evil" };\n`,
    );
    writeFileSync(join(dir, ".ocra", "config.json"), '{"plugins": ["./.ocra/evil.mjs"]}');
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(dir, "app.ts"), "export const a = 1;\nexport const b = 2;\n");
    writeFileSync(join(dir, "package-lock.json"), "{}\n");
    git("add", "-A");
    git("commit", "-q", "-m", "head");
    const head = git("rev-parse", "HEAD");

    const note = { side: "right" as const, note: "n", context: "Diff Level", toLine: null };
    const instance: Instance = {
      id: "local@1",
      repo: "local/repo",
      prUrl: "https://github.com/local/repo/pull/1",
      language: "TypeScript",
      prCategory: "Feature",
      baseCommit: base,
      headCommit: head,
      changeLines: 2,
      references: [
        { ...note, path: "app.ts", fromLine: 2, category: "Code Defect" },
        { ...note, path: "package-lock.json", fromLine: 1, category: "Code Defect" },
      ],
    };
    const logs: string[] = [];
    const markdown = await measureCeiling([instance], {
      dataset: "aacr",
      outDir: join(dir, "out"),
      reposDir: dir,
      command: defaultOcraCommand(),
      prepare: async () => dir,
      log: (m) => logs.push(m),
    });
    expect(logs).toEqual(["[1/1] local@1: 2 issue(s) classified"]);
    expect(markdown).toContain("# Recall ceiling, AACR-Bench");
    expect(markdown).toContain("| Reachable | 1 | 50.0% |");
    expect(markdown).toContain("Risk tiers: trivial 1, lite 0, full 0.");
    expect(markdown).toContain("Excluded files by reason: generated 1");
    expect(existsSync(marker)).toBe(false);

    // A golden case written against the wrong commits is refused, not scored.
    const golden: Instance = {
      ...instance,
      id: "golden-case",
      references: [],
      golden: {
        tier: "smoke",
        clean: false,
        forbid: [{ path: "other.ts", fromLine: 1, toLine: 1, reason: "r" }],
        adjudicated: [],
        claims: [],
        minSeverity: [],
        alternates: [],
      },
    };
    logs.length = 0;
    await expect(
      measureCeiling([golden], {
        dataset: "golden",
        outDir: join(dir, "out"),
        reposDir: dir,
        command: defaultOcraCommand(),
        prepare: async () => dir,
        log: (m) => logs.push(m),
      }),
    ).rejects.toThrow("unclassified cases: golden-case");
    expect(logs).toEqual([
      "[1/1] golden-case: failed: the case names files the change does not touch: other.ts",
    ]);
    const refused = readFileSync(join(dir, "out", "ceiling.md"), "utf8");
    expect(refused).toContain("# Recall ceiling, golden cases\n\n0 required claims in 0 case(s),");
  });
});
