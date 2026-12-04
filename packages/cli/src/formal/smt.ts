import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJson, type SolverAnswer } from "@open-cr-agent/core";
import { z } from "zod";
import { runBounded } from "./bounded-process.js";

// What one Z3 run may use. The solver stops itself at its own time and
// memory; the process is killed at twice each, whatever it is doing.
export interface SolverLimits {
  timeoutMs: number;
  memoryMb: number;
}
const SMT_LIMITS: SolverLimits = { timeoutMs: 10_000, memoryMb: 512 };
const JS_HEAP_MB = 256;
const MAX_ANSWER_BYTES = 64 * 1024;
const MAX_WITNESS_LINES = 40;

const answerSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("found"), witness: z.string() }),
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("failed"), timedOut: z.boolean() }),
]);

// Where the z3-solver package's entry is, or undefined when it is not
// installed (it is an optional dependency).
export function z3Entry(): string | undefined {
  try {
    return createRequire(import.meta.url).resolve("z3-solver");
  } catch {
    return undefined;
  }
}

// Z3 on one script, in a Node process of its own that may read only its own
// script and installed packages, write nothing, start no process and load no
// native code, and that is given no environment: the script is a model's
// text about an untrusted change.
export async function runSmt(
  entry: string,
  script: string,
  signal: AbortSignal,
  limits: SolverLimits = SMT_LIMITS,
): Promise<SolverAnswer> {
  const child = childScript();
  const result = await runBounded({
    file: process.execPath,
    args: [
      "--permission",
      ...[child, ...moduleDirectories(entry)].map((path) => `--allow-fs-read=${path}`),
      "--allow-worker",
      `--max-old-space-size=${JS_HEAP_MB}`,
      "--no-warnings",
      child,
      entry,
      String(limits.timeoutMs),
      String(limits.memoryMb),
      String(limits.memoryMb * 2),
    ],
    env: {},
    stdin: script,
    timeoutMs: limits.timeoutMs * 2,
    maxOutputBytes: MAX_ANSWER_BYTES,
    signal,
  });
  if (result.timedOut) return { status: "failed", reason: "timeout" };
  const answer = answerSchema.safeParse(parseJson(result.stdout));
  if (!answer.success) return { status: "failed", reason: "solver_failed" };
  if (answer.data.status === "failed") {
    return { status: "failed", reason: answer.data.timedOut ? "timeout" : "solver_failed" };
  }
  if (answer.data.status === "none") return { status: "none" };
  return { status: "found", witness: witnessText(answer.data.witness) };
}

// The compiled file beside this one, or the source under the tests.
function childScript(): string {
  const self = fileURLToPath(import.meta.url);
  return join(dirname(self), `smt-child${self.endsWith(".ts") ? ".ts" : ".js"}`);
}

// Every node_modules directory Node looks in from Z3's entry upward: where
// Z3 and what it depends on are, and all that the child may read. The
// permission model refuses a lookup in a directory it may not read, even
// one that holds nothing.
function moduleDirectories(entry: string): string[] {
  const directories: string[] = [];
  for (let dir = dirname(entry); dirname(dir) !== dir; dir = dirname(dir)) {
    if (basename(dir) !== "node_modules") directories.push(join(dir, "node_modules"));
  }
  return directories;
}

// The engine's own switch says nothing about the input.
function witnessText(model: string): string {
  return model
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("fix_applied "))
    .slice(0, MAX_WITNESS_LINES)
    .join("\n");
}
