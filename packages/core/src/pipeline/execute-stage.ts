import { initialSlots, mapWithConcurrency } from "../agent/pool.js";
import { roleCall } from "../agent/settings.js";
import type { SpendLimit } from "../agent/spend-limit.js";
import { addUsage, emptyUsage } from "../agent/usage.js";
import type { AnchorContext, RelocationRequest } from "../anchor/anchor.js";
import { runtimeRelocator } from "../anchor/relocate.js";
import type { Usage } from "../contracts.js";
import {
  DEFAULT_MAX_TASKS,
  type MatrixCell,
  planTasks,
  type ReviewMatrix,
} from "../matrix/matrix.js";
import type { ReviewEvent, TaskOutcome } from "../report/report.js";
import type { ReviewerDefinition } from "../review/reviewer.js";
import { securityReviewed } from "../sarif/evidence.js";
import { touchesSensitivePath } from "../triage.js";
import type { VerifyOptions } from "../verify/verify.js";
import { type EarlyCheck, earlyCheck } from "./early-check.js";
import {
  type ExecuteOptions,
  type JobResult,
  type PreparedPrompt,
  prepareJob,
  preparePrompt,
  reuseJob,
  runJob,
} from "./execute.js";
import {
  guidelinesShown,
  type ReviewHooks,
  type ReviewOptions,
  type RunSettings,
} from "./options.js";
import type { ReviewPlan } from "./plan.js";
import { reusePool } from "./resume.js";

export interface StageContext {
  options: ReviewOptions & ReviewHooks;
  // Read limits, mode and stages here, not from options.
  settings: RunSettings;
  plan: ReviewPlan;
  spendLimit: SpendLimit;
  signal: AbortSignal;
  emit: (event: ReviewEvent) => void;
}

export interface ExecuteStage {
  matrix: ReviewMatrix;
  results: JobResult[];
  // Tasks that never started leave their files unreviewed, not failed.
  notStarted: ReadonlySet<string>;
  // The light-model relocation calls, appended as they are made.
  relocations: readonly Usage[];
  usage(): Usage[];
  warnings: string[];
  // Absent when the run does not verify.
  early?: EarlyCheck;
}

// Dispatch order alone changes. Keep the matrix and report order stable.
async function dispatchOrder(
  cells: MatrixCell[],
  { options, plan, settings, signal }: StageContext,
) {
  if (
    !options.firstPass ||
    options.resume ||
    plan.prior.review ||
    signal.aborted ||
    cells.length < 2 ||
    // A cancellation or spend stop may leave only the first task reviewed.
    // Preserve ADR-0049 even if a reviewer narrowed a sensitive bundle.
    plan.bundles.some((bundle) => touchesSensitivePath(bundle.files))
  )
    return cells;
  const paths = [...new Set(cells.flatMap((c) => c.bundle.files.map((f) => f.newPath)))];
  if (paths.length < 2) return cells;
  try {
    const { baseSha, headSha } = plan.changeRequest;
    const focus = await options.firstPass({ baseSha, headSha, paths });
    if (!focus || signal.aborted) return cells;
    const index = cells.findIndex((c) => c.bundle.files.some((f) => f.newPath === focus.source));
    const cell = cells[index];
    if (!cell) return cells;
    focus.scheduled(index + 1, cells.length, initialSlots(cells.length, settings.concurrency));
    if (index === 0) return cells;
    return [cell, ...cells.slice(0, index), ...cells.slice(index + 1)];
  } catch {
    return cells;
  }
}

// One agent task per (bundle, reviewer) cell of the matrix, within the task
// limit, the run's signal and the review share of the spend limit.
export async function executeStage(
  reviewers: readonly ReviewerDefinition[],
  context: StageContext,
): Promise<ExecuteStage> {
  const { options, settings, plan, emit } = context;
  emit({ type: "stage_started", stage: "plan" });
  const matrix = planTasks(plan.bundles, reviewers, plan.tier, options.reviewerOverrides, {
    ultra: settings.ultra,
    ...(settings.maxTasks !== undefined ? { maxTasks: settings.maxTasks } : {}),
    hasGuidelines: guidelinesShown(plan.guidelines, settings),
    bundling: settings.bundling,
  });
  const warnings: string[] = [];
  const limited = matrix.skipped.filter((s) => s.reason === "task_limit").length;
  if (limited > 0) {
    warnings.push(
      `task limit of ${settings.maxTasks ?? DEFAULT_MAX_TASKS} reached: ${limited} review task(s) skipped; their files are reported as not reviewed`,
    );
  }
  emit({ type: "matrix_planned", tasks: matrix.cells.length, skipped: matrix.skipped });
  emit({ type: "stage_started", stage: "review" });
  const relocations: Usage[] = [];
  const execute = executeOptions(context, relocations);
  execute.securityFiles = securityReviewed(matrix.cells);
  const resume = options.resume;
  const pool = reusePool(resume);
  if (resume) execute.reuse = { pool, runId: resume.runId };
  const notStarted = new Set<string>();
  let unaffordable = 0;
  const skip = (cell: MatrixCell, prompt?: PreparedPrompt) => {
    notStarted.add(cell.taskId);
    const cancelled = context.signal.aborted;
    if (!cancelled) unaffordable++;
    const reason = cancelled
      ? "run cancelled before this task started"
      : `spend limit of $${settings.maxCostUsd} reached`;
    return skipCell(cell, reason, emit, prompt);
  };
  const mayStart = () => !context.signal.aborted && context.spendLimit.mayStartReview();
  const runCell = async (cell: MatrixCell): Promise<JobResult> => {
    if (context.signal.aborted) return skip(cell);
    const prepared = prepareJob(cell, plan, execute);
    const reused = await reuseJob(cell, plan, execute, prepared.key);
    if (reused) return reused;
    if (!mayStart()) return skip(cell);
    const prompt = await preparePrompt(cell, plan, execute, prepared);
    // Caller lookup or a shared planning call can outlast the review budget.
    // Check again before task_started, preserving any plan cost already charged.
    if (!mayStart()) return skip(cell, prompt);
    return runJob(cell, plan, execute, prepared, prompt);
  };
  const early = earlyCheck(matrix.cells, verifyOptions(context), context);
  const queue = await dispatchOrder(matrix.cells, context);
  const completed = await mapWithConcurrency(queue, settings.concurrency, async (cell) => {
    const result = await runCell(cell);
    early?.taskEnded(cell, result.findings);
    return result;
  });
  const results = completed;
  if (queue !== matrix.cells) {
    const order = new Map(matrix.cells.map((c, i) => [c.taskId, i]));
    results.sort((a, b) => (order.get(a.outcome.taskId) ?? 0) - (order.get(b.outcome.taskId) ?? 0));
  }
  if (unaffordable > 0) {
    warnings.push(
      `spend limit of $${settings.maxCostUsd} reached: ${unaffordable} review task(s) did not start; their files are reported as not reviewed`,
    );
  }
  if (resume) warnings.push(...resumeWarnings(resume.runId, pool.unused()));
  warnings.push(...results.flatMap((r) => r.warnings));
  return {
    matrix,
    results,
    notStarted,
    relocations,
    usage: () => [...results.map((r) => r.usage), ...relocations],
    warnings,
    ...(early ? { early } : {}),
  };
}

// One for the calls made while tasks run and the ones Verify makes after.
export function verifyOptions({
  options,
  settings,
  plan,
  spendLimit,
  signal,
}: StageContext): VerifyOptions {
  return {
    runtime: options.runtime,
    diffs: plan.selected,
    context: plan.context,
    signal,
    concurrency: settings.concurrency,
    spendLimit,
    call: roleCall("verifier", options),
  };
}

function executeOptions(
  { options, settings, spendLimit, signal, emit }: StageContext,
  relocations: Usage[],
): ExecuteOptions {
  const relocator = relocatorOf(options, signal, (u) => {
    relocations.push(u);
    spendLimit.charge(u);
  });
  return {
    runtime: options.runtime,
    taskTimeoutMs: settings.taskTimeoutMs,
    abortGraceMs: options.abortGraceMs,
    // Past the spend limit a quote that does not match stays file-level.
    relocate:
      relocator &&
      (async (request: RelocationRequest) =>
        spendLimit.mayCall() ? relocator(request) : undefined),
    ultra: settings.ultra,
    without: settings.without,
    guidelineScope: settings.guidelineScope,
    symbols: options.symbols,
    references: options.references,
    plans: new Map(),
    agents: options,
    keyInputs: keyInputs(options),
    emit,
    // Tasks report spend while they run, so the one that uses up the review
    // share stops every task still running, not only the ones not yet started.
    onUsage: (usage: Usage) => spendLimit.chargeReview(usage),
    signal: AbortSignal.any([signal, spendLimit.reviewSignal]),
  };
}

// The same model name can point to a different provider endpoint. Include
// the caller's configuration hash without storing provider details here.
function keyInputs({ identity }: ReviewOptions): unknown {
  if (!identity?.provenance) return undefined;
  const { ocraVersion, configHash, sampling } = identity.provenance;
  return { ocraVersion, configHash, sampling };
}

// Reused tasks are named in report.tasks (reusedFrom); only what could not be
// reused is worth a warning.
function resumeWarnings(runId: string, unused: number): string[] {
  if (unused === 0) return [];
  return [
    `resumed run ${runId}: ${unused} completed task(s) not reused, their inputs changed (commits, configuration, prompts or ocra version)`,
  ];
}

function relocatorOf(
  options: ReviewOptions & ReviewHooks,
  signal: AbortSignal,
  onUsage: (usage: Usage) => void,
): AnchorContext["relocate"] | undefined {
  if (options.relocate === false) return undefined;
  return (
    options.relocate ??
    runtimeRelocator(options.runtime, signal, onUsage, roleCall("helper", options))
  );
}

function skipCell(
  cell: MatrixCell,
  reason: string,
  emit: (event: ReviewEvent) => void,
  prompt?: PreparedPrompt,
): JobResult {
  const usage = (prompt?.usage ?? []).reduce(addUsage, emptyUsage());
  const outcome: TaskOutcome = {
    taskId: cell.taskId,
    reviewer: cell.reviewer.id,
    bundle: cell.bundle.label,
    files: cell.bundle.files.map((f) => f.newPath),
    status: "cancelled",
    error: reason,
    findings: 0,
    durationMs: 0,
    usage,
  };
  emit({ type: "task_finished", outcome });
  return { outcome, findings: [], usage, warnings: prompt?.warnings ?? [] };
}
