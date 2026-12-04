import type { PriorFinding, ReviewReport } from "@open-cr-agent/core";
import { describe, expect, it } from "vitest";
import { finding, report } from "./conformance.fakes.js";
import { renderSummary } from "./render.js";

const github = { changeRequest: "pull request", authority: "write access" };
const A = "a".repeat(16);
const B = "b".repeat(16);

const earlier: PriorFinding = {
  fingerprint: "e".repeat(16),
  title: "Entries never expire",
  file: "src/cache.ts",
  severity: "warning",
  commented: true,
  verification: "confirmed",
};

function standing(of: ReviewReport): string | undefined {
  const lines = renderSummary({
    report: of,
    commented: new Set(),
    state: { findings: [] },
    text: github,
  }).split("\n");
  return lines[3];
}

describe("the line under the summary's heading", () => {
  it("says how many verified criticals block, before the judge's summary", () => {
    const blocking: ReviewReport = {
      ...report([
        finding(A, { severity: "critical", verification: "confirmed" }),
        finding(B, { severity: "critical", verification: "uncertain" }),
      ]),
      verdict: "significant_concerns",
    };
    expect(standing(blocking)).toBe(
      "**Blocking: 1 verified critical** · 2 criticals · risk tier `lite`",
    );
  });

  it("says nothing blocks under a verdict whose words could be read as a gate", () => {
    const minor: ReviewReport = {
      ...report([1, 2, 3].map((n) => finding(String(n).repeat(16), { severity: "warning" }))),
      verdict: "minor_issues",
    };
    expect(standing(minor)).toBe("**Nothing blocking** · 3 warnings · risk tier `lite`");
  });

  it("counts the earlier findings the verdict still counts", () => {
    const rereview = {
      fixed: [{ ...earlier, fingerprint: "f".repeat(16) }],
      notReproduced: [earlier],
      notRechecked: [],
      unchanged: [],
      dismissed: [],
    };
    expect(standing({ ...report([]), verdict: "approved_with_comments", rereview })).toBe(
      "**Nothing blocking** · still open from earlier: 1 warning · risk tier `lite`",
    );
  });

  it("counts an earlier verified critical that still blocks", () => {
    const rereview = {
      fixed: [],
      notReproduced: [],
      notRechecked: [],
      unchanged: [{ ...earlier, severity: "critical" as const }],
      dismissed: [],
    };
    expect(standing({ ...report([]), verdict: "significant_concerns", rereview })).toBe(
      "**Blocking: 1 verified critical** · still open from earlier: 1 critical · risk tier `lite`",
    );
  });

  it("does not call an overridden verdict blocking, nor an unfinished review clear", () => {
    const critical = report([finding(A, { severity: "critical", verification: "confirmed" })]);
    const overridden: ReviewReport = {
      ...critical,
      verdict: "significant_concerns",
      changeRequest: { ...critical.changeRequest, override: { by: "lead", reason: "hotfix" } },
    };
    expect(standing(overridden)).toMatch(/^\*\*Not blocking: overridden\*\* · /);
    const partial: ReviewReport = {
      ...report([]),
      coverage: [
        { path: "src/a.ts", status: "reviewed" },
        { path: "src/b.ts", status: "unreviewed" },
      ],
    };
    expect(standing(partial)).toMatch(/^\*\*Nothing blocking in what was reviewed\*\* · /);
  });

  it("gives no word on blocking when nothing was reviewed", () => {
    const none: ReviewReport = {
      ...report([]),
      coverage: [{ path: "src/a.ts", status: "unreviewed" }],
    };
    expect(standing(none)).toBe("Risk tier `lite`");
  });
});

describe("the order of the summary", () => {
  it("lists what was fixed and what is still open before it describes the change", () => {
    const body = renderSummary({
      report: {
        ...report([finding(A, { anchor: { method: "file", inDiff: false } })]),
        walkthrough: { overview: "Adds a cache.", groups: [] },
        rereview: {
          fixed: [{ ...earlier, fingerprint: "f".repeat(16) }],
          notReproduced: [earlier],
          notRechecked: [],
          unchanged: [],
          dismissed: [],
        },
      },
      commented: new Set(),
      state: { findings: [] },
      text: github,
    });
    const at = (heading: string) => body.indexOf(heading);
    const order = [
      "### Findings outside the diff",
      "### Fixed since the last review",
      "### Not reported this time, code unchanged",
      "### Walkthrough",
      "<details><summary>Coverage and cost</summary>",
    ].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
