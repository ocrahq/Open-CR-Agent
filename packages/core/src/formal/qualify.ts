import { type CheckTool, type Finding, severityAtLeast } from "../domain.js";

// What a finding's claim turns on, when a solver can say something about it.
export type ClaimKind = "event_order" | "single_input";

const EVENT_ORDER = [
  /\brace(?:s|d)?\b|\bracing\b|\bracy\b/,
  /\bconcurren(?:t|tly|cy)\b/,
  /\binterleav/,
  /\blost updates?\b/,
  /\b(?:double|duplicate|twice|two)\b.{0,40}\b(?:submit|submission|request|click|charge|payment|write|insert|refund)/,
  /\bidempoten/,
  /\b(?:time[- ]of[- ]check|toctou|check[- ]then[- ]act)\b/,
  /\b(?:not|non)[- ]?atomic\b|\batomicity\b/,
  /\b(?:before|after|without)\b.{0,40}\b(?:lock|transaction|commit|await|check(?:ed|s|ing)?)\b/,
  /\bdeadlocks?\b/,
  /\bout[- ]of[- ]order\b|\bordering\b|\border of (?:events|operations|calls)\b/,
];

const SINGLE_INPUT = [
  /\boff[- ]by[- ]one\b/,
  /\b(?:out[- ]of[- ])?bounds?\b|\bboundar(?:y|ies)\b/,
  /\b(?:over|under)flows?\b/,
  /\bround(?:s|ed|ing)?\b|\btruncat/,
  /\bnegative\b|\bdivi(?:de|des|sion) by zero\b|\bmodulo\b/,
  /\b(?:index|length|size|count|limit|offset|page)\b.{0,30}(?:<=|>=|[<>]|\bexceed|\bequal)/,
  /(?:<=|>=)|\b(?:inclusive|exclusive)\b/,
  /\b(?:discount|price|pricing|total|tax|fee|refund|balance|quota|percent(?:age)?)\b/,
  /\b(?:permission|role|scope|privilege|authori[sz]ation)s?\b/,
];

// Decided by code, from what the finding says: a warning or worse the
// report stands behind, whose text names an order of events or a property
// of one input.
export function claimKind(finding: Finding): ClaimKind | undefined {
  if (!severityAtLeast(finding.severity, "warning") || finding.lowConfidence) return undefined;
  const text = `${finding.title}\n${finding.body}`.toLowerCase();
  if (EVENT_ORDER.some((pattern) => pattern.test(text))) return "event_order";
  if (SINGLE_INPUT.some((pattern) => pattern.test(text))) return "single_input";
  return undefined;
}

// An order of events goes to the model checker where the machine has one;
// SMT states a bounded interleaving otherwise.
export function toolFor(kind: ClaimKind, tools: readonly CheckTool[]): CheckTool | undefined {
  if (kind === "event_order" && tools.includes("tlc")) return "tlc";
  return tools.includes("smt") ? "smt" : undefined;
}
