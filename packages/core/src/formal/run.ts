import { parseJsonAnswer } from "../agent/json.js";
import { type OneShot, oneShot } from "../agent/model-call.js";
import { mapWithConcurrency } from "../agent/pool.js";
import type { AgentCallSettings } from "../agent/settings.js";
import type { SpendLimit } from "../agent/spend-limit.js";
import type {
  AgentRuntime,
  FormalChecker,
  ReviewContext,
  SolverAnswer,
  SolverInput,
  Usage,
} from "../contracts.js";
import {
  type CheckSkip,
  type CheckTool,
  compareSeverity,
  type FileDiff,
  type Finding,
  type FormalCheck,
  type ShownCheck,
} from "../domain.js";
import { errorMessage } from "../errors.js";
import { clip, squeeze } from "../text.js";
import {
  MAX_CHECK_ASSUMPTIONS,
  MAX_CHECK_PROPERTY_CHARS,
  MAX_CHECKS_PER_FINDING,
  MAX_COUNTEREXAMPLE_CHARS,
} from "./limits.js";
import { buildSpecificationPrompt, type Specification, specificationSchema } from "./prompt.js";
import { type ClaimKind, claimKind, toolFor } from "./qualify.js";
import { checkSmtModel, smtScripts } from "./smt.js";
import { checkTlaModule, tlaConfig } from "./tla.js";

const SPECIFICATION_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_FORMAL_CHECKS = 5;

export interface FormalCheckSummary {
  // Findings a specification was asked for.
  asked: number;
  // Of those, the checks whose result is shown.
  shown: number;
  notRun: { fingerprint: string; tool: CheckTool; reason: CheckSkip }[];
}

export interface FormalCheckResult {
  findings: Finding[];
  summary: FormalCheckSummary;
  usage: Usage[];
  warnings: string[];
}

export interface FormalCheckOptions {
  runtime: AgentRuntime;
  checker: FormalChecker;
  diffs: readonly FileDiff[];
  context: ReviewContext;
  signal: AbortSignal;
  concurrency: number;
  maxChecks: number;
  spendLimit?: Pick<SpendLimit, "mayCall" | "charge">;
  call?: AgentCallSettings | undefined;
}

interface Candidate {
  finding: Finding;
  kind: ClaimKind;
  tool: CheckTool;
}

// One specification call per qualifying finding, then the solver on the code
// as changed and as fixed (ADR-0091). Only `checks` is added to a finding:
// its severity, verification and place in the report stay as they were, and
// any failure leaves the finding without a result.
export async function runFormalChecks(
  findings: readonly Finding[],
  options: FormalCheckOptions,
): Promise<FormalCheckResult> {
  const summary: FormalCheckSummary = { asked: 0, shown: 0, notRun: [] };
  const result: FormalCheckResult = { findings: [...findings], summary, usage: [], warnings: [] };
  const ask = oneShot(options.runtime, (usage) => {
    result.usage.push(usage);
    options.spendLimit?.charge(usage);
  });
  if (!ask) return result;
  const tools = await options.checker.tools();
  const candidates = selectCandidates(findings, tools, options.maxChecks);
  if (candidates.length === 0) return result;

  const checks = new Map<string, FormalCheck>();
  let unaffordable = 0;
  await mapWithConcurrency(candidates, options.concurrency, async (candidate) => {
    if (options.spendLimit && !options.spendLimit.mayCall()) {
      unaffordable += 1;
      return;
    }
    summary.asked += 1;
    const check = await checkFinding(candidate, options, ask, result.warnings);
    checks.set(candidate.finding.id, check);
    if (check.outcome === "not_run") {
      const { fingerprint } = candidate.finding;
      summary.notRun.push({ fingerprint, tool: check.tool, reason: check.reason });
    } else {
      summary.shown += 1;
    }
  });

  result.findings = findings.map((f) => {
    const check = checks.get(f.id);
    return check
      ? { ...f, checks: [...(f.checks ?? []), check].slice(0, MAX_CHECKS_PER_FINDING) }
      : f;
  });
  if (unaffordable > 0) {
    result.warnings.push(`spend limit reached: ${unaffordable} formal check(s) were not run`);
  }
  return result;
}

function selectCandidates(
  findings: readonly Finding[],
  tools: readonly CheckTool[],
  max: number,
): Candidate[] {
  return findings
    .flatMap((finding) => {
      const kind = claimKind(finding);
      const tool = kind && toolFor(kind, tools);
      return kind && tool ? [{ finding, kind, tool }] : [];
    })
    .sort((a, b) => compareSeverity(a.finding.severity, b.finding.severity))
    .slice(0, max);
}

async function checkFinding(
  { finding, kind, tool }: Candidate,
  options: FormalCheckOptions,
  ask: OneShot,
  warnings: string[],
): Promise<FormalCheck> {
  const notRun = (reason: CheckSkip): FormalCheck => ({ tool, outcome: "not_run", reason });
  let specification: Specification;
  try {
    const patch = options.diffs.find((d) => d.newPath === finding.file)?.patch ?? "";
    const content = await options.context.readFile(finding.file).catch(() => undefined);
    const prompt = buildSpecificationPrompt(tool, kind, finding, patch, content);
    const answer = await ask(
      {
        tier: "standard",
        agent: "verifier",
        call: options.call,
        system: prompt.system,
        user: prompt.user,
        timeoutMs: SPECIFICATION_TIMEOUT_MS,
      },
      options.signal,
    );
    specification = specificationSchema.parse(parseJsonAnswer(answer));
  } catch (error) {
    warnings.push(
      `the formal check of "${clip(finding.title, 80)}" failed: ${errorMessage(error)}`,
    );
    return notRun("call_failed");
  }
  if (!specification.expressible) return notRun("inexpressible");
  const questions = solverQuestions(tool, specification);
  if (questions === undefined) return notRun("invalid_model");

  const run = (input: SolverInput) => options.checker.run(input, options.signal);
  const [changed, fixed] = await Promise.all([run(questions.changed), run(questions.fixed)]);
  const failed = failure(changed) ?? failure(fixed);
  if (failed) return notRun(failed);
  if (changed.status === fixed.status) return notRun("same_outcome");
  if (!(await behaves(questions, changed, fixed, run))) return notRun("vacuous");
  return shown(tool, specification, changed);
}

interface SolverQuestions {
  changed: SolverInput;
  fixed: SolverInput;
  // With SMT: the same models without the violation, which must be
  // satisfiable. TLC reports the states it reached instead.
  changedBehaves?: SolverInput;
  fixedBehaves?: SolverInput;
}

function solverQuestions(tool: CheckTool, spec: Specification): SolverQuestions | undefined {
  if (tool === "tlc") {
    if (checkTlaModule(spec.model) !== undefined) return undefined;
    const input = (fixApplied: boolean): SolverInput => ({
      tool,
      module: spec.model,
      config: tlaConfig(fixApplied),
    });
    return { changed: input(false), fixed: input(true) };
  }
  if (checkSmtModel(spec) !== undefined) return undefined;
  const scripts = smtScripts(spec);
  const input = (script: string): SolverInput => ({ tool, script });
  return {
    changed: input(scripts.changed),
    fixed: input(scripts.fixed),
    changedBehaves: input(scripts.changedBehaves),
    fixedBehaves: input(scripts.fixedBehaves),
  };
}

function failure(answer: SolverAnswer): CheckSkip | undefined {
  return answer.status === "failed" ? answer.reason : undefined;
}

// The side without a counterexample must still have behaviour: a model that
// allows nothing has no counterexample either.
async function behaves(
  questions: SolverQuestions,
  changed: SolverAnswer,
  fixed: SolverAnswer,
  run: (input: SolverInput) => Promise<SolverAnswer>,
): Promise<boolean> {
  const [holding, control] =
    changed.status === "none"
      ? [changed, questions.changedBehaves]
      : [fixed, questions.fixedBehaves];
  if (control) return (await run(control)).status === "found";
  return holding.status === "none" && (holding.states ?? 0) > 1;
}

function shown(tool: CheckTool, spec: Specification, changed: SolverAnswer): ShownCheck {
  const assumptions = spec.assumptions
    .map(squeeze)
    .filter(Boolean)
    .slice(0, MAX_CHECK_ASSUMPTIONS)
    .map((a) => clip(a, MAX_CHECK_PROPERTY_CHARS));
  const base = {
    tool,
    property: clip(squeeze(spec.property), MAX_CHECK_PROPERTY_CHARS),
    assumptions,
    model:
      tool === "smt"
        ? `${spec.model.trimEnd()}\n; violation\n${spec.violation.trim()}`
        : spec.model,
  };
  if (changed.status === "found") {
    return {
      ...base,
      outcome: "counterexample_found",
      counterexample: clip(changed.witness.trim(), MAX_COUNTEREXAMPLE_CHARS),
    };
  }
  return {
    ...base,
    outcome: assumptions.length > 0 ? "holds_under_assumptions" : "no_counterexample",
  };
}
