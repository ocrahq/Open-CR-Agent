import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("indexes each architecture decision by its recorded title", () => {
  const dir = new URL("../docs/adr/", import.meta.url);
  const index = readFileSync(new URL("README.md", dir), "utf8");
  const records = readdirSync(dir).filter(
    (name) => /^\d{4}-/.test(name) && !name.startsWith("0000-"),
  );
  const entries = records.map((name) => {
    const title = readFileSync(new URL(name, dir), "utf8").split("\n")[0]?.replace(/^# /, "");
    return `- [${title}](${name})`;
  });
  expect(index.split("\n").filter((line) => line.startsWith("- ["))).toEqual(entries.sort());
});
