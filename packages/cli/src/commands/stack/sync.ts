import { OcraError } from "@open-cr-agent/core";
import type { StackGit } from "./git.js";
import type { PlacedHost } from "./host.js";
import { readLinks, writeLink } from "./links.js";
import { type Restacked, restack } from "./restack.js";
import { foldMerged, stackOf } from "./tree.js";

export interface Synced extends Restacked {
  merged: string[];
}

async function checkMergedTip(git: StackGit, branch: string, headSha?: string): Promise<string> {
  const tip = await git.commit(`refs/heads/${branch}`);
  if (tip !== headSha) {
    throw new OcraError(
      "INPUT_USAGE",
      `Keeping ${branch}: its local tip does not match a verified head of the merged change request. Inspect the branch and preserve any unpublished commits before retrying sync.`,
    );
  }
  return tip;
}

// Fetches, folds the branches whose change requests merged into their
// parents, deletes them, and restacks what is left (ADR-0053). It pushes
// nothing: submit does.
export async function sync(
  git: StackGit,
  { host }: Pick<PlacedHost, "host">,
  branch: string,
  trunk: string,
): Promise<Synced> {
  await git.assertClean();
  await git.run(["fetch", "--quiet", "--prune", "origin"]);
  const links = await readLinks(git);
  const order = stackOf(links, branch);
  const tips = new Map<string, string>();
  for (const b of order) {
    const request = await host.find(b);
    if (request?.state === "merged") tips.set(b, await checkMergedTip(git, b, request.headSha));
  }
  const remaining = order.filter((b) => !tips.has(b));
  if (tips.has(await git.currentBranch())) {
    await git.run(["switch", "--quiet", remaining[0] ?? trunk]);
  }
  const merged = new Set<string>();
  let folded = links;
  try {
    for (const [b, tip] of tips) {
      // Keep git branch's worktree protections; recheck after any switch or host lookup.
      await checkMergedTip(git, b, tip);
      await git.run(["branch", "--quiet", "-D", "--", b]);
      merged.add(b);
    }
  } finally {
    // If deletion stops midway, only detach children of branches actually removed.
    folded = foldMerged(links, merged, tips);
    for (const [b, link] of folded) {
      const before = links.get(b);
      if (before?.parent !== link.parent || before.parentHead !== link.parentHead) {
        await writeLink(git, b, link);
      }
    }
  }
  const restacked =
    remaining.length > 0 ? await restack(git, folded, remaining, trunk) : { moved: [], kept: [] };
  return { merged: [...merged], ...restacked };
}
