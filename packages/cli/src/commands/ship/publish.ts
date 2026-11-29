import type { StackGit } from "../stack/git.js";

const TITLE_CHARS = 120;

// Titles and paths come from the change: one line each behind a list marker,
// so none can add a trailer or a line of its own.
export function fixMessage(fixed: readonly { title: string; file: string }[]): string {
  const clean = (text: string) => text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  const n = fixed.length;
  return [
    `fix: apply ocra's fixes for ${n} finding${n === 1 ? "" : "s"}`,
    "",
    ...fixed.map((f) => `- ${clean(f.file)}: ${clean(f.title).slice(0, TITLE_CHARS)}`),
    "",
    "ocra ran nothing from the repository to check these edits: the change request's own checks do.",
  ].join("\n");
}

/** Commits exactly the files ocra fixed, as the author, with their git identity and hooks. */
export async function commitFixes(
  git: StackGit,
  paths: readonly string[],
  message: string,
): Promise<string> {
  await git.run(["add", "--end-of-options", ...paths]);
  await git.run(["commit", "--quiet", "-m", message, "--end-of-options", ...paths]);
  return git.run(["rev-parse", "HEAD"]);
}

/** Whether origin's branch is already at HEAD. */
export async function pushed(git: StackGit, branch: string): Promise<boolean> {
  const remote = await git.run(["ls-remote", "--heads", "origin", `refs/heads/${branch}`]);
  return remote.split(/\s/)[0] === (await git.run(["rev-parse", "HEAD"]));
}

/** Pushes the branch to origin and tracks it there; never forced. */
export async function pushBranch(git: StackGit, branch: string): Promise<void> {
  await git.run([
    "push",
    "--quiet",
    "--set-upstream",
    "origin",
    `refs/heads/${branch}:refs/heads/${branch}`,
  ]);
}
