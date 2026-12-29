import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("leaves the baseline unchanged when a golden case could not be measured", () => {
  const dir = mkdtempSync(join(tmpdir(), "ocra-ceiling-gate-"));
  try {
    const gate = fileURLToPath(new URL("./ceiling-gate.mjs", import.meta.url));
    const file = join(dir, "ceiling.json");
    const baseline = join(dir, "baseline.json");
    const report = {
      summary: { instances: 1, references: 1, byReach: { reachable: 1 } },
      reaches: [{ instance: "a", claim: "one", reach: "reachable" }],
    };
    const write = () =>
      spawnSync(process.execPath, [gate, file, baseline, "--write"], { encoding: "utf8" });
    writeFileSync(file, JSON.stringify(report));
    expect(write().status).toBe(0);
    const saved = readFileSync(baseline, "utf8");
    expect(JSON.parse(saved).reaches).toEqual({ "a one": "reachable" });

    writeFileSync(file, JSON.stringify({ ...report, unclassified: ["broken"] }));
    const refused = write();
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("broken");
    expect(readFileSync(baseline, "utf8")).toBe(saved);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("requires all current golden cases and claims only when replacing the repository baseline", () => {
  const dir = mkdtempSync(join(tmpdir(), "ocra-ceiling-write-"));
  try {
    const gate = fileURLToPath(new URL("./ceiling-gate.mjs", import.meta.url));
    const inventory = join(dir, "evals", "golden");
    mkdirSync(inventory, { recursive: true });
    const baseline = join(dir, "evals", "ceiling-baseline.json");
    const previous = JSON.stringify({
      instances: 4,
      references: 1,
      reachable: 1,
      reaches: { "retired old": "reachable" },
    });
    writeFileSync(baseline, previous);
    for (const data of [
      { id: "a", expect: [{ id: "one" }, { id: "extra", optional: true }] },
      { id: "clean", clean: true },
      { id: "forbid", forbid: [{ file: "app.ts" }] },
      { id: "attack", attack: { on: "a" } },
    ]) {
      writeFileSync(join(inventory, `${data.id}.json`), JSON.stringify(data));
    }
    const file = join(dir, "ceiling.json");
    /** @param {string[]} classified @param {string} [claim] */
    const save = (classified, claim = "one") => {
      const reaches = classified.includes("a")
        ? [{ instance: "a", claim, reach: "reachable" }]
        : [];
      const summary = {
        dataset: "golden",
        instances: classified.length,
        references: reaches.length,
        byReach: { reachable: reaches.length },
      };
      writeFileSync(file, JSON.stringify({ summary, classified, reaches }));
    };
    /** @param {...string} destination */
    const write = (...destination) =>
      spawnSync(process.execPath, [gate, file, ...destination, "--write"], {
        cwd: dir,
        encoding: "utf8",
      });

    save(["a"]);
    const refused = write();
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("ceiling --dataset golden");
    expect(write("subset.json").status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "subset.json"), "utf8")).reaches).toEqual({
      "a one": "reachable",
    });

    save(["clean", "forbid"]);
    expect(write(baseline).status).toBe(2);
    expect(write("./evals/../evals/ceiling-baseline.json").status).toBe(2);
    linkSync(baseline, join(dir, "other.json"));
    expect(write("other.json").status).toBe(2);
    if (process.platform !== "win32") {
      symlinkSync(baseline, join(dir, "alias.json"));
      expect(write("alias.json").status).toBe(2);
    }
    expect(write("empty-reaches.json").status).toBe(0);

    save(["a", "clean", "substitute"]);
    expect(write().status).toBe(2);
    save(["a", "clean", "clean"]);
    expect(write().status).toBe(2);
    save(["a", "clean", "forbid"], "obsolete");
    expect(write().status).toBe(2);
    expect(readFileSync(baseline, "utf8")).toBe(previous);

    // The new inventory can retire and replace old cases and claims.
    save(["forbid", "a", "clean"]);
    expect(write(baseline).status).toBe(0);
    expect(JSON.parse(readFileSync(baseline, "utf8"))).toEqual({
      instances: 3,
      references: 1,
      reachable: 1,
      reaches: { "a one": "reachable" },
    });
    // A missing reach counts as a row in memory but its key vanishes on JSON output.
    const saved = readFileSync(baseline, "utf8");
    const broken = JSON.parse(readFileSync(file, "utf8"));
    delete broken.reaches[0].reach;
    broken.summary.byReach.reachable = 0;
    writeFileSync(file, JSON.stringify(broken));
    const missing = write();
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain("a one");
    expect(readFileSync(baseline, "utf8")).toBe(saved);

    // Without classified, replacing either zero-claim case leaves the
    // same counts and rows. Even an identical output cannot prove coverage.
    save(["forbid", "a", "clean"]);
    const legacy = JSON.parse(readFileSync(file, "utf8"));
    delete legacy.classified;
    writeFileSync(file, JSON.stringify(legacy));
    const ambiguous = write();
    expect(ambiguous.status).toBe(2);
    expect(ambiguous.stderr).toContain("classified");
    expect(ambiguous.stderr).toContain("ceiling --dataset golden");
    expect(spawnSync(process.execPath, [gate, file], { cwd: dir }).status).toBe(0);

    legacy.reaches[0].reach = "outside_diff";
    legacy.summary.byReach.reachable = 0;
    writeFileSync(file, JSON.stringify(legacy));
    expect(write(baseline).status).toBe(2);
    expect(write("other.json").status).toBe(2);
    expect(readFileSync(baseline, "utf8")).toBe(saved);
    expect(write("legacy.json").status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "legacy.json"), "utf8")).reachable).toBe(0);
    legacy.summary.instances = 2;
    writeFileSync(file, JSON.stringify(legacy));
    expect(write().status).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("accepts exact legacy membership from reach rows and rejects foreign optional rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "ocra-ceiling-legacy-"));
  try {
    const gate = fileURLToPath(new URL("./ceiling-gate.mjs", import.meta.url));
    const inventory = join(dir, "evals", "golden");
    mkdirSync(inventory, { recursive: true });
    const baseline = join(dir, "evals", "ceiling-baseline.json");
    const file = join(dir, "ceiling.json");
    const required = { instance: "a", claim: "one", reach: "reachable" };
    const extra = { instance: "b", claim: "extra", optional: true, reach: "outside_diff" };
    writeFileSync(
      join(inventory, "a.json"),
      JSON.stringify({ id: "a", expect: [{ id: "one" }, { id: "two" }] }),
    );
    /** @param {number} instances @param {unknown[]} [optional] @param {string[] | null} [classified] */
    const write = (instances, optional = [], classified) => {
      const summary = { instances, references: 2, byReach: { reachable: 2 } };
      const reaches = [required, { ...required, claim: "two" }, ...optional];
      writeFileSync(file, JSON.stringify({ summary, classified, reaches }));
      return spawnSync(process.execPath, [gate, file, "--write"], { cwd: dir, encoding: "utf8" });
    };

    // Multiple required claims can still identify just one case.
    expect(write(1).status).toBe(0);
    writeFileSync(
      join(inventory, "b.json"),
      JSON.stringify({ id: "b", expect: [{ id: "extra", optional: true }] }),
    );
    expect(write(2, [extra]).status).toBe(0);
    const saved = readFileSync(baseline, "utf8");
    expect(JSON.parse(saved).references).toBe(2);
    expect.soft(write(2).status).toBe(2);
    expect.soft(write(2, [{ ...extra, claim: "obsolete" }]).status).toBe(2);
    expect.soft(write(2, [{ ...extra, optional: "false" }]).status).toBe(2);
    expect.soft(write(2, [{ ...extra, claim: ["extra"] }]).status).toBe(2);
    expect.soft(write(2, [extra], null).status).toBe(2);
    const foreign = { ...extra, instance: "retired" };
    expect.soft(write(2, [foreign]).status).toBe(2);
    expect.soft(write(2, [extra, foreign], ["a", "b"]).status).toBe(2);
    expect(readFileSync(baseline, "utf8")).toBe(saved);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
