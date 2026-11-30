import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { git, tryGit } from "./git.js";
import type { Instance } from "./instance.js";

const HOUR = 60 * 60_000;

// Blobless clones keep the full commit graph (needed for merge-base) without
// every historical file version; checking out the head commit then fetches its
// snapshot in one batch, so code search at that commit does not download blobs
// one at a time.
export async function prepareRepository(reposDir: string, instance: Instance): Promise<string> {
  const dir = join(reposDir, instance.repo.replace("/", "__"));
  if (!existsSync(join(dir, ".git"))) {
    await mkdir(reposDir, { recursive: true });
    await git(
      undefined,
      [
        "clone",
        "--filter=blob:none",
        "--no-checkout",
        "--quiet",
        `https://github.com/${instance.repo}.git`,
        dir,
      ],
      { timeoutMs: HOUR },
    );
  }
  for (const commit of [instance.baseCommit, instance.headCommit]) {
    await ensureCommit(dir, commit, instance.prUrl);
  }
  await git(dir, checkoutArgs(instance.headCommit), { timeoutMs: HOUR });
  return dir;
}

// No --end-of-options: git 2.43 (Ubuntu 24.04) rejects it after --detach
// ("--detach does not take a path argument"). The commit is safe as the
// last argument because the dataset admits only hexadecimal commit ids.
export function checkoutArgs(commit: string): string[] {
  return ["checkout", "--quiet", "--force", "--detach", commit];
}

// Some PR commits in the dataset were force-pushed away and are no longer
// fetchable; those PRs are a dataset problem, not a review failure.
export class UnavailableCommitError extends Error {}

async function ensureCommit(dir: string, commit: string, prUrl: string): Promise<void> {
  if (await hasCommit(dir, commit)) return;
  await tryGit(dir, ["fetch", "--quiet", "--end-of-options", "origin", commit], {
    timeoutMs: HOUR,
  });
  if (await hasCommit(dir, commit)) return;
  const pr = /\/pull\/(\d+)/.exec(prUrl)?.[1];
  if (pr) await tryGit(dir, ["fetch", "--quiet", "origin", `pull/${pr}/head`], { timeoutMs: HOUR });
  if (!(await hasCommit(dir, commit)))
    throw new UnavailableCommitError(`commit ${commit} is not available from ${prUrl}`);
}

// A licence text runs to tens of kilobytes; a larger file is passed on empty
// rather than buffered, and reads as unrecognised.
const MAX_ROOT_FILE_BYTES = 1024 * 1024;
const MAX_ROOT_FILES = 16;

// The files at the root of a commit whose names `accept` takes, read from
// git's objects: no checkout, no filter, nothing from the repository runs.
export async function rootFiles(
  dir: string,
  commit: string,
  accept: (name: string) => boolean,
): Promise<{ name: string; text: string }[]> {
  const tree = await git(dir, ["ls-tree", "-z", "-l", "--end-of-options", commit]);
  const blobs = tree.split("\0").flatMap((entry) => {
    const [, object, size, name] = /^\d+ blob ([0-9a-f]+) +(\d+)\t(.+)$/s.exec(entry) ?? [];
    return object && size && name && accept(name) ? [{ object, size: Number(size), name }] : [];
  });
  const files: { name: string; text: string }[] = [];
  for (const blob of blobs.slice(0, MAX_ROOT_FILES)) {
    if (blob.size > MAX_ROOT_FILE_BYTES) {
      files.push({ name: blob.name, text: "" });
      continue;
    }
    files.push({ name: blob.name, text: await git(dir, ["cat-file", "blob", blob.object]) });
  }
  return files;
}

async function hasCommit(dir: string, commit: string): Promise<boolean> {
  return (await tryGit(dir, ["cat-file", "-e", `${commit}^{commit}`])).exitCode === 0;
}
