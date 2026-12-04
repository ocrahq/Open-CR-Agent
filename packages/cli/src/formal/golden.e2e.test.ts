import type { OcraPlugin, ReviewReport } from "@open-cr-agent/core";
import { scratchRepos } from "@open-cr-agent/test-support";
import { afterAll, describe, expect, it } from "vitest";
import { capture, deps } from "../run.fakes.js";
import { run } from "../run.js";
import { GOLDEN_CASES, type GoldenCase } from "./golden-cases.fakes.js";

const repos = scratchRepos("ocra-formal-");
afterAll(repos.removeAll);

const usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, costUsd: 0 };

// A model with fixed habits: reports the case's finding, confirms it, judges
// nothing away and writes the case's specification.
function scriptedModel(c: GoldenCase, specification: object): OcraPlugin {
  return {
    name: "runtime-opencode",
    configure(ctx) {
      ctx.registerRuntime("opencode", () => ({
        name: "scripted",
        async *runTask(spec) {
          yield {
            type: "finding" as const,
            taskId: spec.taskId,
            finding: {
              category: "correctness",
              severity: "warning" as const,
              file: c.file,
              evidence: [],
              ...c.finding,
            },
          };
          yield { type: "done" as const, taskId: spec.taskId };
        },
        async complete(request) {
          if (request.system.includes("SMT-LIB")) {
            return { text: JSON.stringify({ expressible: true, ...specification }), usage };
          }
          const verifies = request.agent === "verifier";
          return { text: verifies ? '[{"index":0,"verdict":"confirmed"}]' : "{}", usage };
        },
      }));
    },
  };
}

async function review(c: GoldenCase, args: string[], specification: object = c.specification) {
  const repo = repos.create();
  repo.commit("init", { [c.file]: c.before });
  repo.write(c.file, c.after);
  const out = capture();
  const err = capture();
  const code = await run(
    ["review", "--format", "json", ...args],
    out,
    err,
    deps(repo.dir, async function* () {}, {
      runtimes: { opencode: async () => scriptedModel(c, specification) },
    }),
  );
  return { code, report: JSON.parse(out.text()) as ReviewReport, err: err.text() };
}

describe("ocra review --formal-checks, on seeded defects", () => {
  // Evidence only: the exit code, the verdict and every finding's standing
  // are those of the same review without the checks.
  it.each(GOLDEN_CASES)(
    "finds the counterexample of the $name and decides nothing by it",
    async (c) => {
      const [on, off] = await Promise.all([review(c, ["--formal-checks"]), review(c, [])]);
      expect(on.report.findings[0]?.checks).toEqual([
        {
          tool: "smt",
          outcome: "counterexample_found",
          property: c.specification.property,
          assumptions: c.specification.assumptions,
          model: `${c.specification.model}\n; violation\n${c.specification.violation}`,
          counterexample: expect.stringMatching(c.counterexample),
        },
      ]);
      expect(on.report.formalChecks).toEqual({ asked: 1, shown: 1, notRun: [] });
      expect(off.report.findings[0]).not.toHaveProperty("checks");
      expect(off.report).not.toHaveProperty("formalChecks");
      expect(on.code).toBe(off.code);
      expect(on.report.verdict).toBe(off.report.verdict);
      const standing = ({ findings }: ReviewReport) =>
        findings.map(({ fingerprint, severity, verification }) => ({
          fingerprint,
          severity,
          verification,
        }));
      expect(standing(on.report)).toEqual(standing(off.report));
    },
  );

  it("shows nothing when the fix changes nothing in the model", async () => {
    const [c] = GOLDEN_CASES.filter((g) => g.name === "off-by-one bound");
    if (!c) throw new Error("case missing");
    const model = c.specification.model.replace("(ite fix_applied (< i n) (<= i n))", "(<= i n)");
    const { report } = await review(c, ["--formal-checks"], { ...c.specification, model });
    expect(report.findings[0]?.checks).toEqual([
      { tool: "smt", outcome: "not_run", reason: "same_outcome" },
    ]);
  });

  it("shows nothing when the fixed code has no behaviour in the model", async () => {
    const [c] = GOLDEN_CASES.filter((g) => g.name === "permission order");
    if (!c) throw new Error("case missing");
    const model = `${c.specification.model}\n(assert (not fix_applied))`;
    const { report } = await review(c, ["--formal-checks"], { ...c.specification, model });
    expect(report.findings[0]?.checks).toEqual([
      { tool: "smt", outcome: "not_run", reason: "vacuous" },
    ]);
  });

  it("prints the result under the finding in the terminal", async () => {
    const [c] = GOLDEN_CASES.filter((g) => g.name === "permission order");
    if (!c) throw new Error("case missing");
    const repo = repos.create();
    repo.commit("init", { [c.file]: c.before });
    repo.write(c.file, c.after);
    const out = capture();
    await run(
      ["review", "--formal-checks"],
      out,
      capture(),
      deps(repo.dir, async function* () {}, {
        runtimes: { opencode: async () => scriptedModel(c, c.specification) },
      }),
    );
    expect(out.text()).toContain("Formal check, Z3 (SMT): counterexample found");
    expect(out.text()).toContain("Property: A suspended user can never edit.");
    expect(out.text()).toMatch(/Counterexample:\n\s+.*suspended -> true/s);
  });
});
