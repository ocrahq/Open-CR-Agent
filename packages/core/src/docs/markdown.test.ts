import { describe, expect, it } from "vitest";
import { markdownLines } from "./markdown.js";

const read = (text: string) =>
  markdownLines(text.split("\n")).map(({ fenced, heading }) =>
    heading ? `h${heading.level} ${heading.title}` : fenced ? "fenced" : "text",
  );

describe("markdownLines", () => {
  it("reads a heading's level and its title without closing hashes", () => {
    expect(read("# One\n### `web/` rules ###\n####### seven\n#none")).toEqual([
      "h1 One",
      "h3 `web/` rules",
      "text",
      "text",
    ]);
  });

  it("reads no heading inside a code fence, whichever delimiter opened it", () => {
    expect(read("```sh\n# a comment\n```\n  ~~~\n## x\n  ~~~\n## Out")).toEqual([
      "fenced",
      "fenced",
      "fenced",
      "fenced",
      "fenced",
      "fenced",
      "h2 Out",
    ]);
  });
});
