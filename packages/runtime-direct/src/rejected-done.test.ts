import {
  isIncompleteReview,
  MAX_AGENT_STEPS,
  RESUME_MESSAGE,
  review,
  WRAP_UP_MESSAGE,
} from "@open-cr-agent/core";
import { describe, expect, it, onTestFinished } from "vitest";
import { patch, vcs } from "../../core/src/pipeline/run.fakes.js";
import { collect, fakeContext } from "../../core/src/runtime/conformance.fakes.js";
import { type Reply, scriptedEndpoint } from "../../core/src/runtime/scripted-endpoint.fakes.js";
import { DirectRuntime } from "./runtime.js";

const FINDING = {
  file: "src/a.ts",
  existingCode: "const a = 1;",
  severity: "warning",
  title: "A finding",
  body: "Its body.",
};

async function setup(script: Reply[]) {
  const server = await scriptedEndpoint(script);
  onTestFinished(() => server.close());
  const runtime = new DirectRuntime({
    models: { standard: ["local/m1"] },
    tools: [],
    env: {},
    providers: { local: { baseUrl: server.url, models: { m1: { input: 3, output: 15 } } } },
  });
  return { server, runtime };
}

describe("rejected task_done calls", () => {
  const invalid = { name: "report_finding", args: { ...FINDING, existingCode: "" } };
  const valid = { name: "report_finding", args: FINDING };
  const done = { name: "task_done", args: {} };
  const malformed = { ...done, extra: { function: { name: done.name, arguments: "{" } } };

  async function run(script: Reply[]) {
    const { server, runtime } = await setup(script);
    const events = await collect(
      runtime.runTask(
        {
          taskId: "t1",
          reviewer: "correctness",
          modelTier: "standard",
          systemPrompt: "system",
          userPrompt: "user",
          context: fakeContext(),
          timeoutMs: 10_000,
        },
        new AbortController().signal,
      ),
    );
    const attempts = events.flatMap((e) => (e.type === "progress" && e.attempt ? [e.attempt] : []));
    return { server, events, attempts };
  }

  it("answers a malformed task_done and counts it without accepting it", async () => {
    const { server, events, attempts } = await run([
      { toolCalls: [malformed] },
      { content: "Stopped." },
      { toolCalls: [done] },
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "done",
      ended: "stopped_early",
      wrapUp: { findings: 0 },
    });
    expect(server.seen[1]?.messages.at(-1)?.content).toBe("Invalid arguments: not JSON");
    expect(attempts).toMatchObject([{ ending: "stopped_early", tools: { task_done: 2 } }]);
  });

  it("accepts a valid task_done alongside a malformed task_done", async () => {
    const { server, events } = await run([{ toolCalls: [malformed, done] }]);
    expect(events.at(-1)).toEqual({ type: "done", taskId: "t1" });
    expect(server.seen).toHaveLength(1);
  });

  it("keeps the step cap and both done calls when wrap-up salvages the finding", async () => {
    const { server, events, attempts } = await run([
      { toolCalls: [invalid, done] },
      { content: "" },
      ...Array.from({ length: MAX_AGENT_STEPS - 2 }, () => ({
        toolCalls: [{ name: "read_file", args: { path: FINDING.file } }],
      })),
      { toolCalls: [valid, done] },
    ]);
    expect(events.at(-1)).toEqual({
      type: "done",
      taskId: "t1",
      ended: "step_cap",
      wrapUp: { findings: 1 },
    });
    expect(server.seen[2]?.messages.at(-1)?.content).toBe(RESUME_MESSAGE);
    expect(server.seen[MAX_AGENT_STEPS]?.messages.at(-1)?.content).toBe(WRAP_UP_MESSAGE);
    expect(events.filter((e) => e.type === "finding")).toHaveLength(1);
    expect(attempts).toMatchObject([
      {
        ending: "step_cap",
        steps: MAX_AGENT_STEPS + 1,
        tools: { task_done: 2, report_finding: 2, read_file: MAX_AGENT_STEPS - 2 },
      },
    ]);
  });

  it("keeps coverage incomplete after a correction without a fresh done call", async () => {
    const { runtime } = await setup([
      { toolCalls: [done, invalid] },
      { toolCalls: [valid] },
      { content: "No more findings." },
      { toolCalls: [done] },
    ]);
    const report = await review({
      runtime,
      vcs: vcs({}, patch(FINDING.file, FINDING.existingCode)),
      reviewers: [
        { id: "correctness", category: "correctness", modelTier: "standard", systemPrompt: "" },
      ],
      stages: { verify: false, judge: false },
    });
    expect(report.coverage).toEqual([
      { path: FINDING.file, status: "incomplete", ended: "stopped_early" },
    ]);
    expect(isIncompleteReview(report)).toBe(true);
    expect(report.tasks).toMatchObject([{ ended: "stopped_early", wrapUp: { findings: 0 } }]);
  });

  it.each(["first", "last"])(
    "accepts a new done call %s in the corrected answer",
    async (order) => {
      const { events, attempts } = await run([
        { toolCalls: order === "first" ? [done, invalid] : [invalid, done] },
        { toolCalls: order === "first" ? [done, valid] : [valid, done] },
      ]);
      expect(events.at(-1)).toEqual({ type: "done", taskId: "t1" });
      expect(attempts).toMatchObject([
        { ending: "done", tools: { task_done: 2, report_finding: 2 } },
      ]);
    },
  );

  it("accepts a separate done call even when the refusal remains", async () => {
    const { events } = await run([{ toolCalls: [invalid, done] }, { toolCalls: [done] }]);
    expect(events.at(-1)).toEqual({
      type: "done",
      taskId: "t1",
      refusedFindings: ["existingCode"],
    });
  });

  it("keeps a later attempt error and skips wrap-up", async () => {
    const { server, events, attempts } = await run([
      { toolCalls: [invalid, done] },
      { status: 401 },
    ]);
    expect(events.at(-1)).toMatchObject({ type: "error", retryable: false });
    expect(attempts).toMatchObject([{ ending: "error", tools: { task_done: 1 } }]);
    expect(server.seen).toHaveLength(2);
  });
});
