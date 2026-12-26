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
      { path: "old.test.ts", via: [], coChanges: 1, together: [source], rule: null },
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
