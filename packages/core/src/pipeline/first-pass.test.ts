import { expect, it, vi } from "vitest";
import { runtime, twoFiles, vcs } from "./run.fakes.js";
import { reviewWithHooks } from "./run.js";

async function run(source: string, maxTasks = 2, diff = twoFiles, concurrency = 1) {
  const rt = runtime(async function* (spec) {
    yield { type: "done", taskId: spec.taskId };
  });
  const scheduled = vi.fn();
  const firstPass = vi.fn(async () => {
    if (source === "offline") throw new Error("offline");
    return { source, scheduled };
  });
  const report = await reviewWithHooks({
    vcs: vcs({}, diff),
    runtime: rt,
    firstPass,
    bundling: { groupingMinFiles: 10, maxFilesPerBundle: 1, maxBundleChars: 100000 },
    limits: { concurrency, maxTasks },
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
  expect(focused.scheduled).toHaveBeenCalledWith(2, 2, 1);
  const together = await run("src/b.ts", 2, twoFiles, 8);
  expect(together.scheduled).toHaveBeenCalledWith(2, 2, 2);
  const first = await run("src/a.ts", 2, twoFiles, 2);
  expect(first.scheduled).toHaveBeenCalledWith(1, 2, 2);
  expect(first.report).toEqual(baseline.report);
  expect(focused.order).toEqual([...baseline.order].reverse());
  expect(focused.report).toEqual(baseline.report);
  expect((await run("unknown")).order).toEqual(baseline.order);
  expect((await run("src/b.ts", 1)).firstPass).not.toHaveBeenCalled();
});

it.each([
  ["new", twoFiles.replaceAll("src/a.ts", "src/auth/validate.ts")],
  ["old", twoFiles.replaceAll("a/src/a.ts", "a/src/auth/validate.ts")],
])("protects the sensitive prefix for the %s path before asking for priority", async (_, diff) => {
  const baseline = await run("offline", 2, diff);
  const focused = await run("src/b.ts", 2, diff);
  expect(focused.order).toHaveLength(2);
  expect(focused.order).toEqual(baseline.order);
  expect(focused.firstPass).not.toHaveBeenCalled();
  expect(focused.scheduled).not.toHaveBeenCalled();
});
