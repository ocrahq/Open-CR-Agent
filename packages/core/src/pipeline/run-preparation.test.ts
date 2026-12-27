import { expect, it, vi } from "vitest";
import type { Usage } from "../contracts.js";
import { CompletionError } from "../errors.js";
import { patch, runtime, vcs } from "./run.fakes.js";
import { reviewWithHooks } from "./run.js";

function usage(costUsd: number): Usage {
  return { inputTokens: 1, outputTokens: 2, reasoningTokens: 0, cachedTokens: 0, costUsd };
}

it.each(["cancel", "spend"])("does not dispatch after %s during caller lookup", async (stop) => {
  const controller = new AbortController();
  const target = "src/second.ts";
  // A full-tier review looks up callers. Hold the promoted cell there until
  // the other admitted task finishes and cancellation or the spend limit wins.
  const diff = [
    patch("src/first.ts", "const a = 1;"),
    patch(target, "export function lookupItem() { return 1; }"),
    ...Array.from({ length: 19 }, (_, i) => patch(`src/other${i}.ts`, "const b = 1;")),
  ].join("\n");
  let release = () => {};
  const pending = new Promise<[]>((resolve) => {
    release = () => resolve([]);
  });
  const started: string[] = [];
  const rt = runtime(async function* ({ taskId }) {
    if (stop === "spend") yield { type: "usage", taskId, ...usage(0.9) };
    yield { type: "done", taskId };
  });
  const usesOf = vi.fn(() => pending);
  const scheduled = vi.fn();
  const report = await reviewWithHooks({
    vcs: vcs({}, diff),
    runtime: rt,
    references: { usesOf },
    signal: controller.signal,
    limits: { maxTasks: 2, concurrency: 2, maxCostUsd: 1 },
    bundling: { groupingMinFiles: 100, maxFilesPerBundle: 1, maxBundleChars: 100000 },
    firstPass: async () => ({ source: target, scheduled }),
    onEvent(event) {
      if (event.type === "task_started") started.push(event.taskId);
      if (event.type === "task_finished" && event.outcome.files.includes("src/first.ts")) {
        if (stop === "cancel") controller.abort();
        release();
      }
    },
  });
  expect(scheduled).toHaveBeenCalledWith(2, 2, 2);
  expect(usesOf).toHaveBeenCalledOnce();
  expect(started).toEqual(["correctness-1"]);
  expect(rt.specs.map((s) => s.taskId)).toEqual(started);
  expect(report.tasks.map((t) => t.status)).toEqual(["completed", "cancelled"]);
  expect(report.coverage.find((c) => c.path === target)?.status).toBe("unreviewed");
  expect(report.usage.costUsd).toBe(stop === "spend" ? 0.9 : 0);
});

it.each(["successful", "failed"])(
  "charges one %s shared plan when it exhausts the review budget",
  async (state) => {
    const rt = runtime(async function* ({ taskId }) {
      yield { type: "done", taskId };
    });
    const complete = vi.fn(async () => {
      if (state === "failed") throw new CompletionError("stopped while planning", usage(0.9));
      return { text: "Check the updated path.", usage: usage(0.9) };
    });
    const charged: Usage[] = [];
    const report = await reviewWithHooks({
      vcs: vcs({}, patch("src/file.ts", "const a = 1;")),
      runtime: Object.assign(rt, { complete }),
      mode: { ultra: true },
      limits: { concurrency: 2, maxCostUsd: 1 },
      onEvent(event) {
        if (event.type === "usage_reported") charged.push(event.usage);
      },
    });
    expect(complete).toHaveBeenCalledOnce();
    expect(report.warnings.filter((w) => w.includes("stopped while planning"))).toHaveLength(
      state === "failed" ? 1 : 0,
    );
    expect(rt.specs).toHaveLength(0);
    expect(charged).toEqual([usage(0.9)]);
    expect(report.usage).toMatchObject(usage(0.9));
    expect(report.tasks.map((t) => t.usage.costUsd)).toEqual([0.9, 0]);
    expect(report.tasks.map((t) => t.status)).toEqual(["cancelled", "cancelled"]);
    expect(report.coverage[0]?.status).toBe("unreviewed");
    expect(report.warnings).toContain(
      "spend limit of $1 reached: 2 review task(s) did not start; their files are reported as not reviewed",
    );
  },
);
