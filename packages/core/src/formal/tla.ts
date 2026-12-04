import { MAX_CHECK_MODEL_CHARS } from "./limits.js";

// The TLA+ a model may write (ADR-0089): one module with the names the
// engine's configuration uses, over the standard modules that only compute.
// The text is read as written, comments included: a module name a comment
// holds is refused too, since a string can hide a comment's end from a
// reader that is not the parser.
const TLA_MODULE = "OcraCheck";
const STANDARD_MODULES = new Set(["Naturals", "Integers", "Sequences", "FiniteSets"]);
const REQUIRED_DEFINITIONS = ["Init", "Next", "Safe"];

export type TlaRefusal =
  | "too_long"
  | "not_one_module"
  | "module_not_allowed"
  | "fix_applied_not_constant"
  | "definition_missing";

export function checkTlaModule(module: string): TlaRefusal | undefined {
  if (module.length > MAX_CHECK_MODEL_CHARS) return "too_long";
  const headers = [...module.matchAll(/^-{4,}\s*MODULE\s+(\w+)\s*-{4,}\s*$/gm)];
  if (headers.length !== 1 || headers[0]?.[1] !== TLA_MODULE) return "not_one_module";
  if (!/^={4,}\s*$/m.test(module)) return "not_one_module";
  if (/\bINSTANCE\b/.test(module)) return "module_not_allowed";
  for (const [, list = ""] of module.matchAll(/\bEXTENDS\b([^\n]*)/g)) {
    const names = list.split(",").map((name) => name.trim());
    if (names.some((name) => !STANDARD_MODULES.has(name))) return "module_not_allowed";
  }
  if (!/\bCONSTANTS?\b[^\n]*\bFixApplied\b/.test(module)) return "fix_applied_not_constant";
  const defined = (name: string) => new RegExp(`^${name}\\s*==`, "m").test(module);
  return REQUIRED_DEFINITIONS.every(defined) ? undefined : "definition_missing";
}

export function tlaConfig(fixApplied: boolean): string {
  return [
    `CONSTANT FixApplied = ${fixApplied ? "TRUE" : "FALSE"}`,
    "INIT Init",
    "NEXT Next",
    "INVARIANT Safe",
    "",
  ].join("\n");
}
