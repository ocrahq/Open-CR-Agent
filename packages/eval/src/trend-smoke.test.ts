import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import type { GoldenCaseScore, GoldenClaimScore } from "./golden-score.js";
import type { ProvenanceSummary } from "./provenance.js";
import { buildTrend } from "./trend.js";
import { renderSmokeCandidates } from "./trend-smoke.js";

const build = { version: "0.33.1", commit: "a".repeat(40), maxAgentSteps: 30, dirty: false };
const setup: ProvenanceSummary = {
  ocraVersion: [build.version],
  promptHash: ["p"],
  configHash: ["c"],
  sampling: [{ temperature: 0, seed: 1 }],
  ocra: [build],
  runtime: ["direct"],
  agents: [{ correctness: { tier: "standard", models: ["test/model"] } }],
};

function score(...claims: GoldenClaimScore[]): GoldenCaseScore {
  const required = claims.filter((c) => !c.optional);
  const reported = claims.filter((c) => c.found).length;
  return {
    expected: required.length,
    found: required.filter((c) => c.found).length,
    reported,
    right: reported,
    claims,
  };
}

const claim = (id: string, found: boolean) => ({ id, found, concern: `Check | ${id}` });
const directory = () => mkdtemp(join(tmpdir(), "ocra-trend-smoke-"));

async function save(
  root: string,
  runId: string,
  cases: Record<string, GoldenCaseScore>,
  options: {
    judge?: string;
    hash?: string;
    provenance?: ProvenanceSummary | null;
    dir?: string;
    installed?: boolean;
  } = {},
) {
  const dir = join(root, options.dir ?? runId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "run.json"), JSON.stringify({ version: 1, ids: Object.keys(cases) }));
  const golden = { casesHash: options.hash ?? "h", recall: 0.5, precision: 1, cases };
  const provenance = options.provenance === undefined ? setup : (options.provenance ?? undefined);
  const info = {
    runId,
    judge: options.judge ?? "test judge",
    ocra: options.installed ? provenance?.ocra?.[0] : build,
  };
  await writeFile(
    join(dir, "summary.json"),
    JSON.stringify({ version: 1, info, summary: { golden, provenance } }),
  );
}

async function trend(root: string, ...args: string[]) {
  let out = "";
  let err = "";
  const code = await main(
    ["trend", root, ...args],
    { write: (s) => (out += s) },
    { write: (s) => (err += s) },
  );
  return { code, out, err };
}

const flag = "--smoke-candidates";

describe("trend --smoke-candidates", () => {
  it("keeps the offline flag exclusive to trend", async () => {
    let err = "";
    const code = await main(
      ["list", "--dataset", "golden", flag],
      { write: () => undefined },
      { write: (s) => (err += s) },
    );
    expect(code).toBe(2);
    expect(err).toContain("Unknown option '--smoke-candidates'");
  });

  it("shortlists only common required claims by id at both inclusive boundaries", async () => {
    const root = await directory();
    for (let n = 1; n <= 10; n++) {
      const claims = [
        claim("low", n <= 3),
        claim("high", n <= 7),
        { ...claim("optional", n <= 5), optional: true as const },
      ];
      await save(root, `baseline/r${n}`, {
        shared: score(...(n % 2 ? claims : claims.reverse())),
        outside: score(claim("rare", n <= 2), claim("often", n <= 8)),
        ...(n < 10 ? { partial: score(claim("low", n <= 4)) } : {}),
      });
    }
    const result = await trend(root, flag);
    expect(result).toMatchObject({ code: 0, err: "" });
    expect(result.out).toContain("| shared#low | Check \\| low | 3/10 | 30.0% |");
    expect(result.out).toContain("| shared#high | Check \\| high | 7/10 | 70.0% |");
    expect(result.out).not.toMatch(/#optional|outside#|partial#/);
    const normal = await trend(root);
    expect(normal.out).toContain("shared#optional (optional)");
    expect(normal.out).not.toContain("Smoke candidates");
  });

  it("selects one series and counts a downloaded run once, naming skipped directories", async () => {
    const root = await directory();
    const hit = { a: score(claim("bug", true)) };
    await save(root, "base-1", hit);
    await save(root, "base-1", hit, { dir: "download" });
    await save(root, "base-2", { a: score(claim("bug", false)) });
    await save(root, "other-1", hit, { hash: "other" });
    await mkdir(join(root, "unscored"));
    await writeFile(join(root, "unscored", "run.json"), "{}");
    expect(await trend(root, flag)).toMatchObject({
      code: 2,
      err: expect.stringContaining("--series"),
    });
    const selected = await trend(root, "--series", "base", flag);
    expect(selected.code).toBe(0);
    expect(selected.out).toContain("| a#bug | Check \\| bug | 1/2 | 50.0% |");
    expect(selected.err).toContain("skipped unscored");
    expect(selected.err).toContain("base-1 was found twice");
  });

  it("explains why one run cannot qualify and why a stable series has no candidates", async () => {
    const root = await directory();
    const all = { a: score(claim("always", true), claim("never", false)) };
    await save(root, "base-1", all);
    expect(await trend(root, flag)).toMatchObject({
      code: 0,
      out: expect.stringContaining("0% or 100%"),
    });
    await save(root, "base-2", all);
    expect(await trend(root, flag)).toMatchObject({
      code: 0,
      out: expect.stringContaining("No required claim"),
    });
  });

  it("distinguishes disjoint runs from stable claims, including for an installed CLI", async () => {
    const root = await directory();
    const installed = { version: build.version, maxAgentSteps: build.maxAgentSteps };
    const options = { installed: true, provenance: { ...setup, ocra: [installed] } };
    await save(root, "base-1", { a: score(claim("bug", true)) }, options);
    await save(root, "base-2", { b: score(claim("bug", false)) }, options);
    expect(await trend(root, flag)).toMatchObject({
      code: 0,
      out: expect.stringContaining("No case was reviewed by every run"),
    });
    await save(root, "base-2", { a: score(claim("bug", false)) }, options);
    expect((await trend(root, flag)).out).toContain("| 1/2 | 50.0% |");
  });

  it.each<[string, GoldenCaseScore]>([
    ["legacy", score({ concern: "No claim id", found: true })],
    ["duplicate", score(claim("bug", true), claim("bug", false))],
    ["missing", score()],
    ["renamed", score(claim("other", false))],
    ["rewritten", score({ ...claim("bug", false), concern: "Changed meaning" })],
    ["changed status", score({ ...claim("bug", false), optional: true })],
    ["inconsistent totals", { ...score(claim("bug", false)), found: 1 }],
  ])("does not silently drop a score with %s claims", async (_, broken) => {
    const root = await directory();
    await save(root, "base-1", { a: score(claim("bug", true)) });
    await save(root, "base-2", { a: score(claim("bug", false)) });
    await save(root, "base-3", { a: broken });
    expect(await trend(root, flag)).toMatchObject({
      code: 2,
      out: "",
      err: expect.stringContaining("rescore"),
    });
  });

  it.each([
    ["empty install", {}, { "test/model": {} }],
    ["blank version", { version: " " }, { "test/model": {} }],
    ["blank binary", { version: "1", bin: " " }, { "test/model": {} }],
    ["no matching entries", { version: "1" }, {}],
    ["unrelated model", { version: "1" }, { "other/model": {} }],
  ] as const)(
    "rejects unusable OpenCode evidence (%s) only for the shortlist",
    async (_, install, catalog) => {
      const root = await directory();
      const provenance = {
        ...setup,
        runtime: ["opencode"],
        opencode: [install],
        catalog: [catalog],
      };
      await save(root, "base-1", { a: score(claim("bug", true)) }, { provenance });
      await save(root, "base-2", { a: score(claim("bug", false)) }, { provenance });
      expect(await trend(root)).toMatchObject({ code: 0, err: "" });
      expect(await trend(root, flag)).toMatchObject({
        code: 2,
        out: "",
        err: expect.stringContaining("OpenCode install and catalog"),
      });
    },
  );

  it.each([{ version: "1" }, { bin: "/opt/opencode" }])(
    "accepts a recorded OpenCode install %j and a matching catalog model",
    async (install) => {
      const root = await directory();
      const provenance = {
        ...setup,
        runtime: ["opencode"],
        opencode: [install],
        agents: [{ correctness: { tier: "standard", models: ["test/model", "mine/declared"] } }],
        catalog: [{ "test/model": {} }],
      };
      await save(root, "base-1", { a: score(claim("bug", true)) }, { provenance });
      await save(root, "base-2", { a: score(claim("bug", false)) }, { provenance });
      expect((await trend(root, flag)).out).toContain("| 1/2 | 50.0% |");
    },
  );

  // The saved-summary loader already checks these flags. In-memory trends
  // must not count the string "false" as a hit or as an optional claim.
  it.each(["found", "optional"])("refuses non-boolean %s even when totals agree", (field) => {
    const runs = [true, false].map((hit, i) => {
      const bad = { ...claim("bug", hit), [field]: "false" };
      return {
        runId: `base-${i}`,
        dir: ".",
        judge: "test judge",
        casesHash: "h",
        provenance: setup,
        overall: { precision: 1, recall: 0.5 },
        cases: { a: score(bad, claim("other", hit)) },
        wrapUps: {},
      };
    });
    expect(() => renderSmokeCandidates(buildTrend(runs))).toThrow(/inconsistent claim scores/);
  });

  it.each<[string, Parameters<typeof save>[3]]>([
    ["non-mock judge", { judge: "mock (word overlap, not comparable)" }],
    ["no provenance", { provenance: null }],
    ["complete review provenance", { provenance: { ...setup, agents: [null] } }],
    ["OpenCode install and catalog", { provenance: { ...setup, runtime: ["opencode"] } }],
    ["uncommitted changes", { provenance: { ...setup, ocra: [{ ...build, dirty: true }] } }],
    ["different build", { provenance: { ...setup, ocra: [{ ...build, commit: "b".repeat(40) }] } }],
  ])("even identical runs need comparable evidence (%s)", async (reason, overrides) => {
    const root = await directory();
    await save(root, "base-1", { a: score(claim("bug", true)) }, overrides);
    await save(root, "base-2", { a: score(claim("bug", false)) }, overrides);
    expect(await trend(root, flag)).toMatchObject({
      code: 2,
      out: "",
      err: expect.stringContaining(reason),
    });
  });

  it.each<[string, Parameters<typeof save>[3]]>([
    ["different judges", { judge: "another judge" }],
    ["different golden cases", { hash: "changed" }],
    ["no provenance", { provenance: null }],
    [
      "different ocra builds",
      { provenance: { ...setup, ocra: [build, { ...build, commit: "b".repeat(40) }] } },
    ],
    ["different prompts", { provenance: { ...setup, promptHash: ["changed"] } }],
    [
      "different model chains",
      {
        provenance: {
          ...setup,
          agents: [{ correctness: { tier: "standard", models: ["test/other"] } }],
        },
      },
    ],
  ])("does not pool runs with %s", async (reason, overrides) => {
    const root = await directory();
    await save(root, "base-1", { a: score(claim("bug", true)) });
    await save(root, "base-2", { a: score(claim("bug", false)) }, overrides);
    expect(await trend(root, flag)).toMatchObject({
      code: 2,
      out: "",
      err: expect.stringContaining(reason),
    });
  });
});
