import { OcraError } from "../errors.js";
import { parseJson } from "../json.js";

// Models often wrap JSON in a Markdown fence or add a sentence around it, and
// that sentence may hold brackets of its own ("see [1]"), which can even be
// JSON: the longest balanced value that parses is the answer.
export function parseJsonAnswer(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const candidate = (fenced ?? text).trim();
  let sawBracket = false;
  let best: { length: number; value: unknown } | undefined;
  const ends = new Map<number, number>();
  for (const { index: start } of candidate.matchAll(/[[{]/g)) {
    sawBracket = true;
    const end = ends.get(start) ?? balancedEnd(candidate, start, ends);
    const length = end + 1 - start;
    if (end < 0 || (best && length <= best.length)) continue;
    const value = parseJson(candidate.slice(start, end + 1));
    if (value !== undefined) best = { length, value };
  }
  if (best) return best.value;
  throw new OcraError(
    "RUNTIME_INVALID_OUTPUT",
    sawBracket ? "the model's JSON did not parse" : "the model answered without JSON",
  );
}

// A single scan can settle thousands of nested candidates, even when their
// enclosing text is unfinished. Keep their ends for the next iteration.
function balancedEnd(text: string, start: number, ends: Map<number, number>): number {
  const stack: number[] = [];
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "[" || char === "{") stack.push(i);
    else if (char === "]" || char === "}") {
      const open = stack.at(-1);
      if (open === undefined || text[open] !== (char === "]" ? "[" : "{")) break;
      stack.pop();
      ends.set(open, i);
      if (stack.length === 0) return i;
    }
  }
  for (const open of stack) ends.set(open, -1);
  return -1;
}
