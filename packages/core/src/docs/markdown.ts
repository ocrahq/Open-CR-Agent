export interface MarkdownLine {
  line: string;
  // Inside a ``` or ~~~ code fence, its delimiters included.
  fenced: boolean;
  // Set when the line is a heading; a line of a code fence never is.
  heading?: { level: number; title: string };
}

// Each line with what Markdown makes of it, so that every reader of a
// document agrees on where a code fence runs and what a heading is.
export function markdownLines(lines: readonly string[]): MarkdownLine[] {
  let open = false;
  return lines.map((line) => {
    const delimiter = /^\s*(```|~~~)/.test(line);
    if (delimiter) open = !open;
    const fenced = open || delimiter;
    const match = fenced ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    return match
      ? { line, fenced, heading: { level: (match[1] ?? "").length, title: match[2] ?? "" } }
      : { line, fenced };
  });
}
