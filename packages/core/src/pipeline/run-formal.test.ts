import { describe, expect, it } from "vitest";
import type { CompletionRequest } from "../contracts.js";
import { usage } from "../fix/fix.fakes.js";
import { fakeChecker, specification } from "../formal/formal.fakes.js";
import { finding, patch, runtime, vcs } from "./run.fakes.js";
import { reviewWithHooks } from "./run.js";

const line = "for (let i = 0; i <= prices.length; i++) sum += prices[i];";
const files = { "src/a.ts": `keep\n${line}` };
const diff = patch("src/a.ts", line);

function checkingRuntime() {
  const requests: CompletionRequest[] = [];
  const rt = runtime(async function* (spec) {
    yield {
      type: "finding",
      taskId: spec.taskId,
      finding: finding("src/a.ts", line, {
        severity: "critical",
        title: "Off-by-one in the total loop",
        body: "The loop reads one element past the end of prices.",
      }),
    };
    yield { type: "done", taskId: spec.taskId };
  });
  rt.complete = async (request) => {
    requests.push(request);
    const writesSpecification = request.system.includes("SMT-LIB");
    if (writesSpecification) return { text: specification(), usage: { ...usage, costUsd: 0.02 } };
    const text =
      request.agent === "verifier"
        ? JSON.stringify([{ index: 0, verdict: "confirmed", reason: "Shown.", critical: true }])
        : "{}";
    return { text, usage: { ...usage, costUsd: 0 } };
  };
  return Object.assign(rt, { requests });
}

const specificationCalls = (rt: ReturnType<typeof checkingRuntime>) =>
  rt.requests.filter((r) => r.system.includes("SMT-LIB"));

describe("review with formal checks", () => {
  it("runs none unless asked", async () => {
    const rt = checkingRuntime();
    const checker = fakeChecker();
    const report = await reviewWithHooks({
      vcs: vcs(files, diff),
      runtime: rt,
      formalChecker: checker,
    });
    expect(specificationCalls(rt)).toEqual([]);
    expect(checker.inputs).toEqual([]);
    expect(report.findings[0]).not.toHaveProperty("checks");
    expect(report).not.toHaveProperty("formalChecks");
  });

  it("puts the solver's result on the finding, in the trace and in the bill", async () => {
    const rt = checkingRuntime();
    const report = await reviewWithHooks({
      vcs: vcs(files, diff),
      runtime: rt,
      formalChecker: fakeChecker(),
      stages: { formalChecks: true },
    });
    expect(report.findings[0]?.checks?.[0]).toMatchObject({
      tool: "smt",
      outcome: "counterexample_found",
      counterexample: "n -> 0",
    });
    expect(report.formalChecks).toEqual({ asked: 1, shown: 1, notRun: [] });
    expect(report.usage.costUsd).toBeCloseTo(0.02);
    expect(report.trace?.findings[0]?.checks).toEqual([
      { tool: "smt", outcome: "counterexample_found" },
    ]);
  });

  // Evidence only (ADR-0089): whatever the solver says, the review decides
  // the same.
  it.each([
    ["a counterexample", fakeChecker()],
    [
      "no counterexample",
      fakeChecker((_input, is) =>
        is.violation && !is.fixed ? { status: "none" } : { status: "found", witness: "n -> 1" },
      ),
    ],
    ["a failed solver", fakeChecker(() => ({ status: "failed", reason: "solver_failed" }))],
  ])("leaves the verdict and every finding's standing as without it, on %s", async (_, checker) => {
    const without = await reviewWithHooks({ vcs: vcs(files, diff), runtime: checkingRuntime() });
    const withChecks = await reviewWithHooks({
      vcs: vcs(files, diff),
      runtime: checkingRuntime(),
      formalChecker: checker,
      stages: { formalChecks: true },
    });
    expect(withChecks.findings[0]?.checks).toHaveLength(1);
    expect(withChecks.verdict).toBe("significant_concerns");
    expect(withChecks.verdict).toBe(without.verdict);
    expect(withChecks.summary).toBe(without.summary);
    expect(withChecks.unverifiedCriticals).toBe(without.unverifiedCriticals);
    expect(withChecks.findings.map(({ checks, ...rest }) => rest)).toEqual(
      without.findings.map(({ id, ...rest }) => ({ ...rest, id: expect.any(String) })),
    );
  });

  it("runs none without a solver, and says so", async () => {
    const rt = checkingRuntime();
    const report = await reviewWithHooks({
      vcs: vcs(files, diff),
      runtime: rt,
      stages: { formalChecks: true },
    });
    expect(specificationCalls(rt)).toEqual([]);
    expect(report.warnings).toContain(
      "formal checks were asked for, but no solver was given: none was run",
    );
  });
});
