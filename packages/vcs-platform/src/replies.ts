import type { PriorFinding } from "@open-cr-agent/core";
import { declinesFinding, findingOf } from "./declined.js";
import type { Bot, PlatformThread } from "./platform.js";

const MAX_REPLIES = 3;
const MAX_REPLY_CHARS = 1_000;

// A thread of ocra's that a maintainer resolved, or answered with a clear
// "won't fix", dismisses its finding. A maintainer is someone with write
// access other than the change request's author, in a comment nobody else
// edited: otherwise the author could resolve or argue a finding away. Any
// other reply from a maintainer dismisses nothing, but the judge weighs it
// when the finding comes back (and cannot drop a confirmed critical for
// it). Replies are collected for every thread of ocra's, not only tracked
// findings, so a finding a reply argued away does not return without it.
export async function repliesByPeople(
  threads: readonly PlatformThread[],
  findings: readonly PriorFinding[],
  bot: Bot,
  maintainer: (login: string | undefined) => Promise<boolean>,
): Promise<{ dismissed: Set<string>; replies: Record<string, string[]> }> {
  const commented = new Set(findings.filter((f) => f.commented).map((f) => f.fingerprint));
  const dismissed = new Set<string>();
  const replies: Record<string, string[]> = {};
  for (const thread of threads) {
    const fingerprint = findingOf(thread, bot);
    if (!fingerprint) continue;
    const said: string[] = [];
    let declined = false;
    for (const r of thread.comments.slice(1)) {
      const own = r.editor === undefined || r.editor === r.author;
      if (!own || !(await maintainer(r.author))) continue;
      if (declinesFinding(r.body)) declined = true;
      else if (r.body.trim() !== "") said.push(r.body.trim().slice(0, MAX_REPLY_CHARS));
    }
    if (commented.has(fingerprint)) {
      const resolved = thread.resolved && (await maintainer(thread.resolvedBy));
      if (resolved || declined) {
        dismissed.add(fingerprint);
        continue;
      }
    }
    if (said.length > 0) replies[fingerprint] = said.slice(-MAX_REPLIES);
  }
  return { dismissed, replies };
}
