import { z } from "zod";
import { redact } from "./redact.js";

export const revision = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

// A deliberately narrow projection of the local plan. A sender must also apply
// its repository exclusions. No source, globs, free text or execution claims.
const path = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      value.length <= 512 &&
      /^[\w@+./-]+$/.test(value) &&
      value
        .split("/")
        .every((p) => p !== "" && p !== "." && p !== ".." && !/^\.(?:git|env)(?:\.|$)/i.test(p)) &&
      !redact(value).redacted,
  );
const count = z.number().int().nonnegative().max(100);
const history = z.strictObject({ source: path, commits: count.min(1), lastSharedAgo: count });
const rule = z.strictObject({
  source: path,
  kind: z.literal("line_limit"),
  lines: z.number().int().nonnegative().max(1e7),
  limit: z.number().int().positive().max(1e7),
});
const suggestion = z
  .strictObject({
    path: path.refine((p) => /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(p)),
    via: z.array(path).min(1).max(2).optional(),
    history: history.optional(),
    rule: rule.optional(),
  })
  .refine((row) => {
    const links = [...(row.via ?? []), row.history?.source, row.rule?.source].filter(
      (p) => p !== undefined,
    );
    return (
      links.length > 0 &&
      !links.includes(row.path) &&
      new Set(row.via).size === (row.via?.length ?? 0)
    );
  });

// Nested in pullRequest so that repository, number and head cannot be detached.
// Only for explicit sharing with findings. Invalid evidence drops as a unit.
export const sharedTestEvidenceSchema = z
  .strictObject({
    version: z.literal(1),
    baseSha: revision,
    historyDepth: count,
    suggestions: z.array(suggestion).min(1).max(3),
  })
  .refine(
    ({ suggestions, historyDepth }) =>
      new Set(suggestions.map((s) => s.path)).size === suggestions.length &&
      suggestions.every(({ history: h }) => !h || h.commits + h.lastSharedAgo <= historyDepth),
  );

export type SharedTestEvidence = z.output<typeof sharedTestEvidenceSchema>;
