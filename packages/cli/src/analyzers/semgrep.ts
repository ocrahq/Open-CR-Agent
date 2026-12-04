import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { type ChangeAnalyzer, parseSarifLog, type SourceFile } from "@open-cr-agent/core";
import { isNotFound } from "@open-cr-agent/core/internal";

// Semgrep as an analyzer of the review (ADR-0090). It scans copies of the
// reviewed files in a directory of its own with the rules this package
// ships, so nothing of the reviewed tree configures it: no rule, no ignore
// file, no `nosemgrep` comment. It is given no proxy and told to send no
// metrics and check no version, so it has nothing to reach over the network.

const RULES_DIR = fileURLToPath(new URL("../../analyzers/semgrep", import.meta.url));
const RUN_TIMEOUT_MS = 120_000;
const RULE_TIMEOUT_SECONDS = 5;
const MAX_SARIF_BYTES = 20 * 1024 * 1024;
const STOPPED = "it was stopped before it finished";
// Semgrep reads it from the directory it scans.
const IGNORE_FILE = ".semgrepignore";

type Exec = (
  args: readonly string[],
  options: { cwd: string; env: Record<string, string>; signal: AbortSignal },
) => Promise<void>;

export interface SemgrepOptions {
  env: Readonly<Record<string, string | undefined>>;
  // Only tests replace these.
  exec?: Exec;
  rulesDir?: string;
}

export function semgrepAnalyzer(options: SemgrepOptions): ChangeAnalyzer {
  const exec = options.exec ?? runSemgrep;
  return {
    name: "Semgrep",
    analyze: async (files, signal) => {
      const dir = await mkdtemp(join(tmpdir(), "ocra-semgrep-"));
      try {
        const source = join(dir, "source");
        const home = join(dir, "home");
        const output = join(dir, "results.sarif");
        await mkdir(home);
        await writeSources(source, files);
        await exec(
          [
            "scan",
            "--config",
            options.rulesDir ?? RULES_DIR,
            "--sarif",
            "--output",
            output,
            "--metrics=off",
            "--disable-version-check",
            "--disable-nosem",
            "--no-git-ignore",
            "--oss-only",
            "--quiet",
            "--timeout",
            String(RULE_TIMEOUT_SECONDS),
            ".",
          ],
          {
            cwd: source,
            env: {
              PATH: options.env.PATH ?? "/usr/bin:/bin",
              HOME: home,
              XDG_CONFIG_HOME: join(home, ".config"),
              XDG_CACHE_HOME: join(home, ".cache"),
              SEMGREP_SETTINGS_FILE: join(home, "settings.yml"),
              SEMGREP_SEND_METRICS: "off",
              SEMGREP_ENABLE_VERSION_CHECK: "0",
              LANG: "C.UTF-8",
            },
            signal: AbortSignal.any([signal, AbortSignal.timeout(RUN_TIMEOUT_MS)]),
          },
        );
        if ((await stat(output)).size > MAX_SARIF_BYTES) {
          throw new Error(`its results are larger than ${MAX_SARIF_BYTES} bytes`);
        }
        return parseSarifLog(withOwnRuleIds(await readFile(output, "utf8")));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

// Semgrep puts the path of a rule's file before its id, which names this
// machine's directories in every result.
const RULE_FILE_PATH = /^.*\.(?=ocra\.[a-z]+\.[a-z-]+$)/;

function withOwnRuleIds(sarif: string): string {
  return JSON.stringify(
    JSON.parse(sarif, (key, value: unknown) =>
      (key === "ruleId" || key === "id") && typeof value === "string"
        ? value.replace(RULE_FILE_PATH, "")
        : value,
    ),
  );
}

async function writeSources(root: string, files: readonly SourceFile[]): Promise<void> {
  await mkdir(root);
  for (const file of files) {
    const path = insideRoot(file.path);
    if (path === undefined) continue;
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.text);
  }
}

// The path as it is written under the scanned directory: relative, inside
// it, and never the file that tells Semgrep what to skip.
function insideRoot(path: string): string | undefined {
  const normalized = posix.normalize(path.replaceAll("\\", "/"));
  if (normalized === "." || normalized.startsWith("../") || posix.isAbsolute(normalized)) {
    return undefined;
  }
  if (posix.basename(normalized) === IGNORE_FILE) return undefined;
  return normalized;
}

// Semgrep starts its engine as a child of its own, so the whole process
// group is stopped. Its output quotes the scanned files: none of it is read.
const runSemgrep: Exec = (args, { cwd, env, signal }) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error(STOPPED));
    const grouped = process.platform !== "win32";
    const child = spawn("semgrep", [...args], { cwd, env, stdio: "ignore", detached: grouped });
    const stop = () => {
      try {
        if (grouped && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    };
    signal.addEventListener("abort", stop, { once: true });
    const ended = (error?: Error) => {
      signal.removeEventListener("abort", stop);
      if (error) reject(error);
      else resolve();
    };
    child.once("error", (error) =>
      ended(isNotFound(error) ? new Error("semgrep is not installed on this machine") : error),
    );
    child.once("exit", (code) => {
      if (code === 0) ended();
      else ended(new Error(signal.aborted ? STOPPED : `semgrep exited with ${code}`));
    });
  });
