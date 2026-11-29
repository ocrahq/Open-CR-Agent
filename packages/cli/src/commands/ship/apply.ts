import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import type { MendResult } from "@open-cr-agent/cloud-contract";
import { OcraError } from "@open-cr-agent/core";
import { applyHunks } from "@open-cr-agent/core/internal";

type Edit = MendResult["items"][number]["edits"][number];

function within(top: string, file: string): boolean {
  const inside = relative(top, file);
  return inside !== "" && !inside.split(sep).includes("..");
}

// Writes a round's proposed edits into the clone, whose files are the head's:
// ocra ship refuses a clone with changes before it reviews. A path from
// outside the clone or through a link is refused, so an edit lands only on
// the file the round read.
export async function applyEdits(root: string, edits: readonly Edit[]): Promise<string[]> {
  const top = await realpath(root);
  const byPath = new Map<string, Edit[]>();
  for (const edit of edits) byPath.set(edit.path, [...(byPath.get(edit.path) ?? []), edit]);
  const written: { path: string; file: string; content: string }[] = [];
  for (const [path, hunks] of byPath) {
    const file = resolve(top, path);
    if (!within(top, file) || !within(top, await realpath(file))) {
      throw new OcraError("INPUT_USAGE", `An edit names a path outside the repository: ${path}`);
    }
    if (!(await lstat(file)).isFile()) {
      throw new OcraError("INPUT_USAGE", `An edit names something other than a file: ${path}`);
    }
    written.push({ path, file, content: applyHunks(await readFile(file, "utf8"), hunks) });
  }
  // Every file is read and patched before any is written, so a refusal leaves the clone as it was.
  for (const { file, content } of written) await writeFile(file, content);
  return written.map((w) => w.path);
}
