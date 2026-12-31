import { describe, expect, it } from "vitest";
import type { SessionMessage } from "./session-outcome.js";
import { promptSession } from "./session-prompt.js";

const REPORT_TOOL = "ocra_report_finding";
const input = {
  title: "t",
  agent: "a",
  model: "google/m",
  system: "s",
  user: "u",
  tools: {},
  maxSteps: 30,
};

const DONE = "ocra_task_done";
const resume = { doneTool: DONE, message: "Finish the review." };
const step = (parts: SessionMessage["parts"], cost = 0.1): SessionMessage => ({
  info: { role: "assistant", cost, tokens: { input: 100, output: 10 } },
  parts: [{ type: "step-start" }, ...parts],
});
const read = step([{ type: "tool", tool: "ocra_read_file", state: { status: "completed" } }]);
const report = (title: string) =>
  step([{ type: "tool", tool: REPORT_TOOL, state: { status: "completed", input: { title } } }]);

const wrapUp = {
  agent: "wrap",
  tools: { ocra_read_file: false, ocra_report_finding: true },
  maxSteps: 2,
  message: "Report what you confirmed.",
};

describe("OpenCode session recovery", () => {
  it.each(["transport", "cancelled", "empty", "sdk error", "unread", "recovered"])(
    "keeps the last readable session when a resumed prompt fails (%s)",
    async (mode) => {
      const controller = new AbortController();
      let prompts = 0;
      let reads = 0;
      const first = [read, report("first")];
      const api = {
        create: async () => ({ data: { id: "s1" } }),
        prompt: async () => {
          if (++prompts === 1) return { data: {} };
          if (mode === "cancelled") controller.abort();
          throw new Error("lost transport");
        },
        messages: async () => {
          if (++reads === 1) return { data: first };
          if (mode === "empty") return { data: [] };
          if (mode === "sdk error") return { error: { message: "unavailable" } };
          if (mode === "unread") return { data: [{ info: { role: 7 } }] };
          if (mode === "recovered") return { data: [...first, report("second")] };
          throw new Error("cannot read session");
        },
        abort: async () => ({ data: true }),
      } as never;
      const outcome = await promptSession(
        api,
        { ...input, resume },
        REPORT_TOOL,
        controller.signal,
      );
      expect(prompts).toBe(2);
      expect(reads).toBe(2);
      expect(outcome.resumed).toBe(true);
      expect(outcome.error).toEqual(
        mode === "cancelled"
          ? { message: "cancelled", retryable: false }
          : { message: "lost transport", retryable: true },
      );
      const recovered = mode === "recovered";
      const steps = recovered ? 3 : 2;
      expect(outcome.steps).toBe(steps);
      expect(outcome.usage.inputTokens).toBe(steps * 100);
      expect(outcome.usage.costUsd).toBeCloseTo(steps * 0.1);
      expect(outcome.findings).toEqual(
        recovered ? [{ title: "first" }, { title: "second" }] : [{ title: "first" }],
      );
      expect(outcome.toolCalls).toEqual([
        "ocra_read_file",
        REPORT_TOOL,
        ...(recovered ? [REPORT_TOOL] : []),
      ]);
      expect(outcome.unreadMessages).toBe(mode === "unread" ? 1 : undefined);
    },
  );

  it("keeps both earlier turns when the finished wrap-up and its recovery read fail", async () => {
    let reads = 0;
    const api = {
      create: async () => ({ data: { id: "s1" } }),
      prompt: async () => ({ data: {} }),
      messages: async () => {
        if (++reads === 1) return { data: [report("first")] };
        if (reads === 2) return { data: [report("first"), report("second")] };
        throw new Error("disconnected");
      },
    } as never;
    const attempt = await promptSession(
      api,
      { ...input, resume, wrapUp },
      REPORT_TOOL,
      new AbortController().signal,
    );
    const after = await attempt.wrapUp?.();
    expect(reads).toBe(4);
    expect(after?.error).toEqual({
      message: "could not read the finished session: disconnected",
      retryable: false,
    });
    expect(after?.resumed).toBe(true);
    expect(after?.findings).toEqual([{ title: "first" }, { title: "second" }]);
    expect(after?.usage.costUsd).toBeCloseTo(0.2);
    expect(after?.steps).toBe(2);
    expect(attempt.error).toBeUndefined();
  });
});
