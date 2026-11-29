import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyEdits } from "./apply.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ocra-ship-apply-"));
  await mkdir(join(root, "src"));
  await writeFile(join(root, "src", "a.ts"), "one\ntwo\nthree\nfour\n");
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe("the edits ocra ship writes into the clone", () => {
  it("replaces whole lines, the later ones first so the earlier keep their numbers", async () => {
    const paths = await applyEdits(root, [
      { path: "src/a.ts", startLine: 1, endLine: 1, replacement: "ONE\nONE-B" },
      { path: "src/a.ts", startLine: 3, endLine: 4, replacement: "" },
    ]);
    expect(paths).toEqual(["src/a.ts"]);
    expect(await readFile(join(root, "src", "a.ts"), "utf8")).toBe("ONE\nONE-B\ntwo\n");
  });

  it("writes nothing when one path leaves the repository or is a link", async () => {
    const outside = { path: "../x.ts", startLine: 1, endLine: 1, replacement: "x" };
    const first = { path: "src/a.ts", startLine: 1, endLine: 1, replacement: "changed" };
    await expect(applyEdits(root, [first, outside])).rejects.toThrow(/outside the repository/);
    await symlink(join(root, "src", "a.ts"), join(root, "link.ts"));
    const linked = { path: "link.ts", startLine: 1, endLine: 1, replacement: "x" };
    await expect(applyEdits(root, [first, linked])).rejects.toThrow(/other than a file/);
    const elsewhere = await mkdtemp(join(tmpdir(), "ocra-ship-elsewhere-"));
    await writeFile(join(elsewhere, "b.ts"), "b\n");
    await symlink(elsewhere, join(root, "ext"));
    const through = { path: "ext/b.ts", startLine: 1, endLine: 1, replacement: "x" };
    await expect(applyEdits(root, [first, through])).rejects.toThrow(/outside the repository/);
    expect(await readFile(join(elsewhere, "b.ts"), "utf8")).toBe("b\n");
    await rm(elsewhere, { recursive: true, force: true });
    expect(await readFile(join(root, "src", "a.ts"), "utf8")).toBe("one\ntwo\nthree\nfour\n");
  });
});
