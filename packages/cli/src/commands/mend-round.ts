import {
  type MendLevel,
  type MendResult,
  type MendState,
  mendResultSchema,
} from "@open-cr-agent/cloud-contract";
import { treeSitterSyntax } from "@open-cr-agent/code-graph";
import { addUsage, emptyUsage, type Usage } from "@open-cr-agent/core";
import { type MendRound, mendRound, type StoredFinding } from "@open-cr-agent/core/internal";
import type { ReviewArgs } from "./review/args.js";
import type { ReviewDeps } from "./review/deps.js";
import { startRuntime } from "./review/execute-run.js";
import { type ReviewIo, resolveRun } from "./review/resolve-run.js";

const MAX_CHECK_NAME_CHARS = 200;

export interface RoundAsk {
  findings: readonly StoredFinding[];
  checks?: boolean;
  conflicts?: boolean;
  level: MendLevel;
  protectedPaths: readonly string[];
  state?: MendState;
  expectedHead?: string;
  maxCostUsd?: number;
  instructions?: string;
}

export interface RoundRan {
  result: MendResult;
  usage: Usage;
}

// One round of ocra mend on the change `args` names, as the command runs it
// and ocra ship's watch runs each of its rounds.
export async function runMendRound(
  args: ReviewArgs,
  ask: RoundAsk,
  io: ReviewIo,
  deps: ReviewDeps,
): Promise<RoundRan | "interrupted"> {
  const run = await resolveRun(args, io, deps, { logged: false });
  const { runtime, stopCloud } = await startRuntime(run, deps, {});
  const stopListening = deps.onInterrupt?.(() => run.interrupt.abort());
  let usage: Usage = emptyUsage();
  try {
    const limit = ask.maxCostUsd ?? run.config.maxCostUsd;
    const round = await mendRound({
      findings: ask.findings,
      ...(ask.checks ? { checks: true } : {}),
      ...(ask.conflicts ? { conflicts: true } : {}),
      vcs: run.vcs,
      runtime,
      syntax: treeSitterSyntax(),
      level: ask.level,
      effort: run.config.effort,
      roles: run.config.roles,
      protectedPaths: ask.protectedPaths,
      ...(ask.state ? { state: ask.state } : {}),
      ...(ask.expectedHead !== undefined ? { expectedHead: ask.expectedHead } : {}),
      ...(limit !== undefined ? { maxCostUsd: limit } : {}),
      ...(ask.instructions ? { instructions: ask.instructions } : {}),
      signal: run.interrupt.signal,
      onUsage: (spent) => (usage = addUsage(usage, spent)),
    });
    if (run.interrupt.signal.aborted) return "interrupted";
    for (const warning of round.warnings) run.warn(warning);
    return { result: mendResultSchema.parse(resultOf(round, usage)), usage };
  } finally {
    stopListening?.();
    stopCloud();
    await runtime.dispose?.();
  }
}

function resultOf(round: MendRound, usage: Usage): MendResult {
  return {
    headSha: round.headSha,
    outcome: round.outcome,
    stopped: round.stopped ?? null,
    commitSha: round.sha ?? null,
    mergeParent: round.mergeParent ?? null,
    items: round.items.map((item) => ({
      fingerprint: item.id,
      check: item.check?.slice(0, MAX_CHECK_NAME_CHARS) ?? null,
      conflict: item.conflict ?? null,
      resolved: item.resolved ?? null,
      regions: (item.regions ?? []).map((r) => ({
        line: r.line,
        ours: r.ours.join("\n"),
        theirs: r.theirs.join("\n"),
        resolved: r.lines.join("\n"),
      })),
      outcome: item.outcome,
      reason: item.reason ?? null,
      cause: item.cause ?? null,
      edits: (item.edits ?? []).map((e) => ({ ...e })),
    })),
    state: round.state,
    usage,
  };
}
