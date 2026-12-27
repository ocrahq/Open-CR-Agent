import { describe, expect, it } from "vitest";
import { type EvidenceInput, evidencePath, testEvidence } from "./test-evidence.js";

const source = "src/value.ts";
const input: EvidenceInput = {
  files: [source, "src/wrap.ts", "old.test.ts", "link.test.ts", "audit.test.ts", "more.test.ts"],
  lines: new Map([
    ["src/wrap.ts", ['export { value } from "./value.js"']],
    ["link.test.ts", ['import { value } from "./src/wrap.js"']],
    ["audit.test.ts", ['const all = import.meta.glob<string>("./**/*.{ts,tsx}", {']],
    ["more.test.ts", ['import "./src/wrap.js";']],
  ]),
  history: [{ changed: [source, "old.test.ts"], removed: [] }],
};

describe("unchanged test evidence", () => {
  it("reserves room for each signal and explains the route to the change", () => {
    expect(testEvidence(input, [source], []).picks).toEqual([
      {
        path: "link.test.ts",
        via: ["src/wrap.ts", source],
        coChanges: 0,
        together: [],
        rule: null,
      },
      {
        path: "old.test.ts",
        via: [],
        coChanges: 1,
        lastSharedAgo: 0,
        together: [source],
        rule: null,
      },
      { path: "audit.test.ts", via: [], coChanges: 0, together: [], rule: "./**/*.{ts,tsx}" },
    ]);
  });
  it("never uses an edited, renamed or deleted test or an excluded bridge", () => {
    expect(
      testEvidence(input, [source, "link.test.ts"], ["old.test.ts", "src/wrap.ts", "audit.test.ts"])
        .picks,
    ).toEqual([]);
  });
  it("ends both lifetimes and does not share votes between repositories", () => {
    for (const file of [source, "old.test.ts"]) {
      const history = [
        ...input.history,
        { changed: [], removed: [file] },
        { changed: [file], removed: [] },
      ];
      expect(testEvidence({ ...input, history }, [source], []).history).toEqual([]);
    }
    expect(testEvidence({ ...input, history: [] }, [source], []).history).toEqual([]);
  });
  it("refuses unsafe paths and gives no guess from a basename alone", () => {
    for (const name of [
      "../x.ts",
      "/x.ts",
      "x/../a.ts",
      ".GiT/foo.ts",
      "bad\nlabel.ts",
      "a\\b.ts",
      "C:/a.ts",
      ".env",
      "x\u202etest.ts",
    ])
      expect(evidencePath(name), name).toBe(false);
    expect(
      testEvidence({ files: ["value.test.ts"], history: [], lines: new Map() }, [source], []).picks,
    ).toEqual([]);
  });
  it("keeps a directory hint local to its literal folder", () => {
    const lines = new Map([["a.test.ts", ['const dir=join(root, ".notes");', "readdirSync(dir)"]]]);
    const data = { files: ["a.test.ts"], lines, history: [] };
    expect(testEvidence(data, [".notes/a.md"], []).picks[0]?.rule).toBe(".notes/");
    expect(testEvidence(data, [".notes2/a.md"], []).picks).toEqual([]);
  });
});

it("expires old evidence, including when newer unrelated edits touch the test", () => {
  const recent = { changed: ["old.test.ts"], removed: [] };
  const history = [...input.history, ...Array.from({ length: 99 }, () => recent)];
  expect(testEvidence({ ...input, history }, [source], []).history[0]?.lastSharedAgo).toBe(99);
  expect(testEvidence({ ...input, history: [...history, recent] }, [source], []).history).toEqual(
    [],
  );
});
it("uses an extra import below the rule threshold and explains pressure at the boundary", () => {
  const lines = new Map(input.lines);
  lines.set("audit.test.ts", [
    'const all=import.meta.glob("./**/*.{ts,tsx}")',
    'src.split("\\n").length > 200',
  ]);
  const plan = (count: number) =>
    testEvidence({ ...input, lines, projected: new Map([[source, count]]) }, [source], []).picks;
  expect(plan(179).map((p) => p.path)).toEqual(["link.test.ts", "old.test.ts", "more.test.ts"]);
  expect(plan(180)[2]?.pressure).toEqual({ path: source, lines: 180, limit: 200 });
});
it("uses history to reach a second changed source", () => {
  const files = [...input.files, "other.ts", "b.test.ts"];
  const history = [
    ...input.history,
    ...input.history,
    { changed: ["other.ts", "b.test.ts"], removed: [] },
  ];
  const picks = testEvidence({ ...input, files, history }, [source, "other.ts"], []).picks;
  expect(picks[1]?.path).toBe("b.test.ts");
});

describe("rule evidence in fixture builders", () => {
  const glob = 'import.meta.glob("./**/*.{ts,tsx}")';
  function inspect(rows: string[]) {
    const data = {
      files: [source, "fixture.test.ts"],
      lines: new Map([["fixture.test.ts", rows]]),
      projected: new Map([[source, 490]]),
      history: [],
    };
    return testEvidence(data, [source], []).picks;
  }

  it("does not allocate a slot to a quoted example, string argument or comment", () => {
    for (const line of [
      `  'const files=${glob};'`,
      `write("limit.ts", '${glob}')`,
      `// const files=${glob}`,
      `/* ${glob} */`,
      `\`${glob}\``,
    ])
      expect(inspect([line])).toEqual([]);
    expect(inspect(["const example = 'join(root, \"src\")';", "readdirSync(dir)"])).toEqual([]);
    expect(inspect(['const dir = join(root, "src");', "// readdirSync(dir)"])).toEqual([]);
  });

  it("ignores quoted thresholds without hiding a real source check", () => {
    const rows = [
      `const files = ${glob}`,
      String.raw`// src.split("\n").length > 100`,
      String.raw`  .filter(([, src]) => src.split("\n").length > 500)`,
    ];
    expect(inspect(rows)[0]?.pressure?.limit).toBe(500);
    expect(inspect(['...readdirSync(join(root, "src"))'])[0]?.rule).toBe("src/");
  });
});
