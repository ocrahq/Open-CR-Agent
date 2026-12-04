import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { manualPages } from "./manual-pins.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));

// The site parses each page's front matter as YAML and fails its build on
// one it cannot read, such as an unquoted value holding ": ".
describe("the manual's front matter", () => {
  for (const page of manualPages(root)) {
    it(`${relative(root, page)} is YAML with a title and a description`, () => {
      const match = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(page, "utf8"));
      expect(match).not.toBeNull();
      const data = parse(match?.[1] ?? "");
      expect(typeof data.title).toBe("string");
      expect(typeof data.description).toBe("string");
    });
  }
});

it("lists every manual page in both languages and in both navigation files", () => {
  const pages = manualPages(root).map((page) => relative(join(root, "docs/manual"), page));
  /** @param {string} language */
  const slugs = (language) =>
    pages
      .filter((page) => page.startsWith(language + sep))
      .map((page) =>
        page
          .slice(language.length + 1, -4)
          .split(sep)
          .join("/"),
      )
      .sort();
  const english = slugs("en");
  expect(english.length).toBeGreaterThan(0);
  expect(slugs("zh")).toEqual(english);
  for (const language of ["en", "zh"]) {
    const meta = JSON.parse(readFileSync(join(root, "docs/manual", language, "meta.json"), "utf8"));
    expect(
      meta.pages.filter(/** @param {string} item */ (item) => !item.startsWith("---")).sort(),
      language,
    ).toEqual(english);
  }
});
