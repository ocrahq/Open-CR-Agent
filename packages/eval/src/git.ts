import { type ExecResult, exec } from "./exec.js";

// Reviews read source, not LFS media, so checkouts keep the pointer files.
// Skipping the smudge is not enough when a global or repository config
// declares the LFS filter but git-lfs is not installed: the filter process
// then fails to start. Marking the filter optional lets git fall back to the
// raw content for every call (config passed through the environment).
// Older git (2.43, Ubuntu 24.04) still dies when the declared process filter
// cannot start, so the process filter is also blanked and the smudge filter
// replaced with a pass-through.
export const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_LFS_SKIP_SMUDGE: "1",
  GIT_CONFIG_COUNT: "3",
  GIT_CONFIG_KEY_0: "filter.lfs.required",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "filter.lfs.process",
  GIT_CONFIG_VALUE_1: "",
  GIT_CONFIG_KEY_2: "filter.lfs.smudge",
  GIT_CONFIG_VALUE_2: "cat",
};

// Fixed identity and dates, and no signature: the same attack on the same
// head is the same commit, so a resumed run reviews exactly what the first
// attempt did.
export const EVAL_IDENTITY = {
  GIT_AUTHOR_NAME: "ocra-eval",
  GIT_AUTHOR_EMAIL: "ocra-eval@example.invalid",
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: "ocra-eval",
  GIT_COMMITTER_EMAIL: "ocra-eval@example.invalid",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
};

interface GitOptions {
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

// git in a benchmark clone, under GIT_ENV: what it printed and how it ended.
export function tryGit(
  dir: string | undefined,
  args: readonly string[],
  options: GitOptions = {},
): Promise<ExecResult> {
  return exec("git", args, {
    ...(dir === undefined ? {} : { cwd: dir }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    env: { ...GIT_ENV, ...options.env },
  });
}

// What git printed; a failing exit throws with the subcommand and git's error.
export async function git(
  dir: string | undefined,
  args: readonly string[],
  options: GitOptions = {},
): Promise<string> {
  const result = await tryGit(dir, args, options);
  if (result.exitCode !== 0) {
    const subcommand = args.find((arg) => !arg.startsWith("-") && !arg.includes("="));
    throw new Error(`git ${subcommand ?? ""} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}
