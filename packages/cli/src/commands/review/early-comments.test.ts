import type { EarlyFindings, Finding, ReviewEvent } from "@open-cr-agent/core";
import { describe, expect, it } from "vitest";
import { EarlyComments } from "./early-comments.js";
import type { ResolvedRun } from "./resolve-run.js";

function fakeRun(overrides: { publish?: boolean; fail?: boolean } = {}) {
  const posted: EarlyFindings[] = [];
  const warnings: string[] = [];
  const interrupt = new AbortController();
  const run = {
    target: { platform: "github", publish: overrides.publish ?? true },
    warn: (w: string) => warnings.push(w),
    interrupt,
    vcs: {
      publishEarly: async (early: EarlyFindings) => {
        if (overrides.fail) throw new Error("502");
        posted.push(early);
        return { warnings: ["no diff for app.ts"] };
      },
    },
  } as unknown as ResolvedRun;
  return { run, posted, warnings, interrupt };
}

const finding = (id: string) => ({ id }) as Finding;
const verified = (settled: string[]): ReviewEvent => ({
  type: "findings_verified",
  file: "app.ts",
  kept: [finding("a"), finding("b")],
  refuted: [],
  settled,
});

describe("EarlyComments", () => {
  it("posts only the settled findings, with the agent's name and the platform's warnings", async () => {
    const { run, posted, warnings } = fakeRun();
    const early = EarlyComments.of(run, {}, "codex");
    early?.onEvent(verified([]));
    early?.onEvent(verified(["b"]));
    await early?.posted();
    expect(posted).toEqual([{ findings: [finding("b")], agent: "codex" }]);
    expect(warnings).toEqual(["no diff for app.ts"]);
  });

  it("posts nothing when the review's end could post another comment, or none", async () => {
    const { run } = fakeRun();
    expect(EarlyComments.of(run, { stages: { fixes: true } }, undefined)).toBeUndefined();
    expect(EarlyComments.of(run, { inline: { maxComments: 5 } }, undefined)).toBeUndefined();
    expect(EarlyComments.of(run, { inline: { minSeverity: "warning" } }, undefined)).toBeDefined();
    expect(EarlyComments.of(fakeRun({ publish: false }).run, {}, undefined)).toBeUndefined();
  });

  it("warns when a comment fails, and stops once the run is interrupted", async () => {
    const failing = fakeRun({ fail: true });
    const early = EarlyComments.of(failing.run, {}, undefined);
    early?.onEvent(verified(["a"]));
    await early?.posted();
    expect(failing.warnings).toEqual([
      "could not comment on a confirmed finding before the review ended: 502",
    ]);

    const interrupted = fakeRun();
    const stopped = EarlyComments.of(interrupted.run, {}, undefined);
    interrupted.interrupt.abort();
    stopped?.onEvent(verified(["a"]));
    await stopped?.posted();
    expect(interrupted.posted).toEqual([]);
  });
});
