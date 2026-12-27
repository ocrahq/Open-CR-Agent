import { exclusionMatcher, type ReviewPreview, testEvidence } from "@open-cr-agent/core/internal";
import { evidenceSnapshot } from "@open-cr-agent/vcs-local/internal";
import { forTerminal } from "../../io/terminal.js";
import type { CliPlanOutput } from "./plan-schema.js";
import type { ResolvedRun } from "./resolve-run.js";

type Evidence = NonNullable<CliPlanOutput["testEvidence"]>;

export async function evidenceFor(run: ResolvedRun, preview: ReviewPreview): Promise<Evidence> {
  const base = preview.changeRequest.baseSha;
  try {
    if (preview.oldPaths.length > 30) return { base, status: "large_change", suggestions: [] };
    const excluded = [...preview.oldPaths, ...preview.excluded.map((e) => e.path)];
    const input = await evidenceSnapshot(
      run.root,
      base,
      preview.lineChanges,
      exclusionMatcher(run.config.exclude),
    );
    return {
      base,
      status: "ready",
      historyDepth: input.history.length,
      suggestions: testEvidence(input, preview.selected, excluded).picks,
    };
  } catch {
    // Missing history or a capped scan must not prevent an ordinary plan.
    return { base, status: "unavailable", suggestions: [] };
  }
}

export function renderEvidence({ base, status, suggestions }: Evidence): string {
  const lines = ["", `Unchanged tests to inspect · base ${base.slice(0, 8)} · no tests run`];
  if (status === "large_change") lines.push("  Skipped: more than 30 files changed.");
  else if (status === "unavailable")
    lines.push("  Skipped: base unavailable or scan limit reached.");
  else if (!suggestions.length)
    lines.push("  No matching imports, co-changes or directory rules found.");
  for (const [i, item] of suggestions.entries()) {
    lines.push(`  ${i + 1}. ${item.path}`);
    if (item.via.length) lines.push(`     Imports  ${item.via.join(" → ")}`);
    if (item.coChanges) {
      const extra = item.together.length - 1;
      lines.push(
        `     History  ${item.together[0]}${extra > 0 ? ` + ${extra} more` : ""} · ${item.coChanges} co-change${item.coChanges === 1 ? "" : "s"} · last ${item.lastSharedAgo === 0 ? "at base" : `${item.lastSharedAgo} commits ago`}`,
      );
    }
    if (item.pressure)
      lines.push(
        `     Size estimate  ${item.pressure.path} · ~${item.pressure.lines} lines / ${item.pressure.limit} limit`,
      );
    if (item.rule) lines.push(`     Directory scan  ${item.rule}`);
  }
  return forTerminal(`${lines.join("\n")}\n`);
}
