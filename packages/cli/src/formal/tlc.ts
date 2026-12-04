import { accessSync, constants } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { SolverAnswer } from "@open-cr-agent/core";
import { runBounded } from "./bounded-process.js";

// Where the operator's TLA+ tools are: the path of tla2tools.jar.
const TLA_TOOLS_JAR = "OCRA_TLA2TOOLS_JAR";

const TLC_TIMEOUT_MS = 30_000;
const JAVA_HEAP_MB = 512;
const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_TRACE_LINES = 60;

export interface TlcInstall {
  java: string;
  jar: string;
}

// TLC runs only where the machine already has both a Java runtime on PATH
// and the TLA+ tools the environment names; ocra downloads neither.
export function tlcInstall(env: NodeJS.ProcessEnv): TlcInstall | undefined {
  const jar = env[TLA_TOOLS_JAR];
  if (jar === undefined || !isAbsolute(jar) || !readable(jar)) return undefined;
  const java = javaOnPath(env);
  return java === undefined ? undefined : { java, jar };
}

function javaOnPath(env: NodeJS.ProcessEnv): string | undefined {
  const names = process.platform === "win32" ? ["java.exe"] : ["java"];
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    for (const name of names) {
      const path = join(dir, name);
      if (readable(path, constants.X_OK)) return path;
    }
  }
  return undefined;
}

function readable(path: string, mode: number = constants.R_OK): boolean {
  try {
    accessSync(path, mode);
    return true;
  } catch {
    return false;
  }
}

// TLC on one module, in a directory of its own that is removed afterwards.
// The module is a model's text about an untrusted change: core has refused
// every module but the four that only compute, so it has no operator that
// reads a file or runs a command. Java gets no environment, a heap limit and
// that directory as its home, so it reads no settings of the user's.
export async function runTlc(
  install: TlcInstall,
  module: string,
  config: string,
  signal: AbortSignal,
  timeoutMs: number = TLC_TIMEOUT_MS,
): Promise<SolverAnswer> {
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "ocra-tlc-"));
    await writeFile(join(dir, "OcraCheck.tla"), module);
    await writeFile(join(dir, "OcraCheck.cfg"), config);
    const result = await runBounded({
      file: install.java,
      args: [
        `-Xmx${JAVA_HEAP_MB}m`,
        "-XX:+UseParallelGC",
        `-Duser.home=${dir}`,
        `-Djava.io.tmpdir=${dir}`,
        "-cp",
        install.jar,
        "tlc2.TLC",
        "-workers",
        "1",
        "-deadlock",
        "-metadir",
        join(dir, "states"),
        "-config",
        "OcraCheck.cfg",
        "OcraCheck.tla",
      ],
      env: {},
      cwd: dir,
      stdin: "",
      timeoutMs,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      signal,
    });
    if (result.timedOut) return { status: "failed", reason: "timeout" };
    return readTlcOutput(result.stdout);
  } catch {
    return { status: "failed", reason: "solver_failed" };
  } finally {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const VIOLATED = /^Error: Invariant Safe is violated/m;
const COMPLETED = /^Model checking completed\. No error has been found\./m;
const DISTINCT_STATES = /([\d,]+) distinct states? found/;
const TRACE_START = /^Error: The behavior up to this point is:/m;
const TRACE_END = /^\d[\d,]* states? generated/m;

// What TLC printed, read by the lines it prints for a finished run. Anything
// else (a parse error, a deadlock report, cut output) is a failure, never
// "no counterexample".
export function readTlcOutput(output: string): SolverAnswer {
  const text = output.replace(/\r\n/g, "\n");
  if (VIOLATED.test(text)) return { status: "found", witness: trace(text) };
  const states = DISTINCT_STATES.exec(text)?.[1];
  if (!COMPLETED.test(text) || states === undefined) {
    return { status: "failed", reason: "solver_failed" };
  }
  return { status: "none", states: Number(states.replaceAll(",", "")) };
}

function trace(text: string): string {
  const start = TRACE_START.exec(text);
  if (start === null) return "";
  const rest = text.slice(start.index + start[0].length);
  const end = TRACE_END.exec(rest);
  return (end === null ? rest : rest.slice(0, end.index))
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "" && !/^\/\\ FixApplied\b/.test(line))
    .slice(0, MAX_TRACE_LINES)
    .join("\n");
}
