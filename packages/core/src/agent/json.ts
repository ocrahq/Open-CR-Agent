import { OcraError } from "../errors.js";

// Models often wrap JSON in a Markdown fence or add a sentence around it, and
// that sentence may hold brackets of its own ("see [1]"), which can even be
// JSON: the longest balanced value that parses is the answer.
export function parseJsonAnswer(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const candidate = (fenced ?? text).trim();
  let sawBracket = false;
  let best: { length: number; value: unknown } | undefined;
  for (
    let start = candidate.search(/[[{]/);
    start >= 0;
    start = nextBracket(candidate, start + 1)
  ) {
    sawBracket = true;
    const end = balancedEnd(candidate, start);
    if (end < 0 || (best && end + 1 - start <= best.length)) continue;
    try {
      best = { length: end + 1 - start, value: JSON.parse(candidate.slice(start, end + 1)) };
    } catch {}
  }
  if (best) return best.value;
  throw new OcraError(
    "RUNTIME_INVALID_OUTPUT",
    sawBracket ? "the model's JSON did not parse" : "the model answered without JSON",
  );
}

function nextBracket(text: string, from: number): number {
  const offset = text.slice(from).search(/[[{]/);
  return offset < 0 ? -1 : from + offset;
}

function balancedEnd(text: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "[" || char === "{") stack.push(char === "[" ? "]" : "}");
    else if (char === "]" || char === "}") {
      if (stack.pop() !== char) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}
