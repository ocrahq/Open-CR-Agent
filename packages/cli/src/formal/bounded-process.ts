import { spawn } from "node:child_process";

export interface BoundedRun {
  file: string;
  args: readonly string[];
  // The child's whole environment: it inherits nothing.
  env: Record<string, string>;
  cwd?: string;
  stdin: string;
  timeoutMs: number;
  // Output past this is dropped.
  maxOutputBytes: number;
  signal: AbortSignal;
}

export interface BoundedResult {
  code: number | null;
  stdout: string;
  timedOut: boolean;
}

// One solver run: no shell, a fixed environment, killed outright at the
// time limit or when the review stops. Never rejects.
export function runBounded(run: BoundedRun): Promise<BoundedResult> {
  return new Promise((resolve) => {
    const child = spawn(run.file, [...run.args], {
      ...(run.cwd === undefined ? {} : { cwd: run.cwd }),
      env: run.env,
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let timedOut = false;
    const kill = () => child.kill("SIGKILL");
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, run.timeoutMs);
    if (run.signal.aborted) kill();
    else run.signal.addEventListener("abort", kill, { once: true });
    const finish = (code: number | null) => {
      clearTimeout(timer);
      run.signal.removeEventListener("abort", kill);
      resolve({ code, stdout: Buffer.concat(chunks).toString("utf8"), timedOut });
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const room = run.maxOutputBytes - size;
      if (room <= 0) return;
      chunks.push(chunk.subarray(0, room));
      size += Math.min(chunk.length, room);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(run.stdin);
    child.once("error", () => finish(null));
    child.once("close", finish);
  });
}
