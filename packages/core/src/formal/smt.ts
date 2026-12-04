import { MAX_CHECK_MODEL_CHARS } from "./limits.js";

// The SMT-LIB a model may write (ADR-0091): declarations, definitions and
// assertions only, over one Bool the engine owns. No command that reads or
// writes a file, sets an option, prints or runs the solver gets through, so
// the engine alone decides what is asked and when.
const COMMANDS = new Set(["declare-const", "declare-fun", "define-fun", "assert"]);
const FIX_DECLARATION = /^\(\s*declare-const\s+fix_applied\s+Bool\s*\)$/;

export interface SmtModel {
  // Declarations and what the code does, with and without the fix.
  model: string;
  // One Bool term: true when the property is broken.
  violation: string;
}

export type SmtRefusal =
  | "too_long"
  | "unbalanced"
  | "not_a_command"
  | "command_not_allowed"
  | "fix_applied_not_declared_once"
  | "violation_not_one_term";

export function checkSmtModel({ model, violation }: SmtModel): SmtRefusal | undefined {
  if (model.length + violation.length > MAX_CHECK_MODEL_CHARS) return "too_long";
  const forms = topLevelForms(model);
  if (forms === undefined) return "unbalanced";
  let declared = 0;
  for (const form of forms) {
    const head = /^\(\s*([^\s()]+)/.exec(form)?.[1];
    if (head === undefined) return "not_a_command";
    if (!COMMANDS.has(head)) return "command_not_allowed";
    if (FIX_DECLARATION.test(form)) declared += 1;
    else if (declaresFixApplied(form)) return "fix_applied_not_declared_once";
  }
  if (declared !== 1) return "fix_applied_not_declared_once";
  const term = topLevelForms(violation);
  if (term === undefined) return "unbalanced";
  return term.length === 1 ? undefined : "violation_not_one_term";
}

function declaresFixApplied(form: string): boolean {
  return /^\(\s*(?:declare-const|declare-fun|define-fun)\s+(?:fix_applied|\|fix_applied\|)(?=[\s()])/.test(
    form,
  );
}

// The four questions one check asks. The two without the violation show that
// the code has some behaviour in the model, changed and fixed: a model that
// rules everything out would otherwise read as "no counterexample".
export function smtScripts({ model, violation }: SmtModel) {
  const script = (fixed: boolean, violated: boolean) =>
    [
      model,
      `(assert ${fixed ? "fix_applied" : "(not fix_applied)"})`,
      ...(violated ? [`(assert ${violation})`] : []),
    ].join("\n");
  return {
    changed: script(false, true),
    fixed: script(true, true),
    changedBehaves: script(false, false),
    fixedBehaves: script(true, false),
  };
}

// The text of each top-level parenthesised form, or undefined when the
// parentheses do not balance or text stands outside them. Comments, strings
// and quoted symbols may hold parentheses.
function topLevelForms(text: string): string[] | undefined {
  const forms: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === ";") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
    } else if (c === '"' || c === "|") {
      const end = closingQuote(text, i, c);
      if (end === undefined) return undefined;
      if (depth === 0) return undefined;
      i = end;
    } else if (c === "(") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (c === ")") {
      depth -= 1;
      if (depth < 0) return undefined;
      if (depth === 0) forms.push(text.slice(start, i + 1));
    } else if (depth === 0 && c !== undefined && !/\s/.test(c)) {
      return undefined;
    }
  }
  return depth === 0 ? forms : undefined;
}

// A string doubles a quote to hold one; a quoted symbol holds none.
function closingQuote(text: string, from: number, quote: string): number | undefined {
  for (let i = from + 1; i < text.length; i += 1) {
    if (text[i] !== quote) continue;
    if (quote === '"' && text[i + 1] === '"') i += 1;
    else return i;
  }
  return undefined;
}
