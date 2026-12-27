import { expect, it, vi } from "vitest";
import { runtime, twoFiles, vcs } from "./run.fakes.js";
import { reviewWithHooks } from "./run.js";

async function run(source: string, maxTasks = 2) {
  const rt = runtime(async function* (spec) {
    yield { type: "done", taskId: spec.taskId };
  });
  const scheduled = vi.fn();
  const firstPass = vi.fn(async () => {
    if (source === "offline") throw new Error("offline");
    return { source, scheduled };
  });
  const report = await reviewWithHooks({
    vcs: vcs({}, twoFiles),
    runtime: rt,
    firstPass,
    bundling: { groupingMinFiles: 10, maxFilesPerBundle: 1, maxBundleChars: 100000 },
    limits: { concurrency: 1, maxTasks },
  });
  return {
    scheduled,
    firstPass,
    order: rt.specs.map((s) => s.taskId),
    report: report.tasks.map((t) => t.taskId),
  };
}
it("dispatches the trusted cell first without changing task membership or report order", async () => {
  const baseline = await run("offline");
  const focused = await run("src/b.ts");
  expect(focused.order).toHaveLength(2);
  expect(focused.scheduled).toHaveBeenCalledWith(2, 2);
  expect(focused.order).toEqual([...baseline.order].reverse());
  expect(focused.report).toEqual(baseline.report);
  expect((await run("unknown")).order).toEqual(baseline.order);
  expect((await run("src/b.ts", 1)).firstPass).not.toHaveBeenCalled();
});
