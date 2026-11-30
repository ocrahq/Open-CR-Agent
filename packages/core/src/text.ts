// Code unit order: the same on every machine, where localeCompare follows the
// locale of the process.
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// At most `max` characters, the last an ellipsis when the text was cut, and
// never half a surrogate pair, which is not valid in a request body.
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const kept = text.slice(0, Math.max(0, max - 1));
  const last = kept.charCodeAt(kept.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? kept.slice(0, -1) : kept}…`;
}

// Every run of whitespace, line breaks included, as one space, and none at
// either end: a text for one line of a report, a log or a prompt field.
export function squeeze(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
