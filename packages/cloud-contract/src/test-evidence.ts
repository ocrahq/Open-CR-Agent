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

// History alone, or an ambiguous source, must never move a task.
export function structuralSource(item: z.output<typeof suggestion> | undefined) {
  const source = item?.via?.at(-1) ?? item?.rule?.source;
  if (
    !source ||
    (item?.rule && item.rule.source !== source) ||
    (item?.history && item.history.source !== source)
  )
    return;
  return source;
}

const focusChoiceSchema = z.strictObject({
  index: z.number().int().min(0).max(2),
  confirmations: count.min(2),
});
export const focusAnswerSchema = z.strictObject({ choice: focusChoiceSchema.nullable() });
const schedule = focusChoiceSchema
  .extend({
    from: z.number().int().positive().max(1e6),
    tasks: z.number().int().positive().max(1e6),
    slots: z.number().int().positive().optional(),
  })
  .refine((x) => x.from <= x.tasks && (x.slots === undefined || x.slots <= x.tasks));

// Nested in pullRequest so that repository, number and head cannot be detached.
// Only for explicit sharing with findings. Invalid evidence drops as a unit.
export const sharedTestEvidenceSchema = z
  .strictObject({
    version: z.literal(1),
    firstPass: schedule.optional(),
    baseSha: revision,
    historyDepth: count,
    suggestions: z.array(suggestion).min(1).max(3),
  })
  .refine(
    ({ suggestions, historyDepth, firstPass }) =>
      (!firstPass || !!structuralSource(suggestions[firstPass.index])) &&
      new Set(suggestions.map((s) => s.path)).size === suggestions.length &&
      suggestions.every(({ history: h }) => !h || h.commits + h.lastSharedAgo <= historyDepth),
  );

export type SharedTestEvidence = z.output<typeof sharedTestEvidenceSchema>;
