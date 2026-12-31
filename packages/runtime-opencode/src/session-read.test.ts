import { type AgentEvent, ChainRunner } from "@open-cr-agent/core";
import { createOpencodeClient } from "@opencode-ai/sdk/v2";
import { describe, expect, it } from "vitest";
import { promptSession } from "./session-prompt.js";

// The SDK returns failed reads in the result by default, including network
// failures. Exercise its real response handling without opening a connection.
function scriptedSession(failure: "http" | "network" | "persistent" | "resume" | "none") {
  let reads = 0;
  let prompts = 0;
  const { session } = createOpencodeClient({
    baseUrl: "http://localhost",
    fetch: async (request) => {
      const { method, url } = new Request(request);
      if (new URL(url).pathname === "/session") return Response.json({ id: "s1" });
      if (method === "POST") {
        prompts++;
        return Response.json({});
      }
      reads++;
      if (
        failure === "persistent" ||
        (failure === "resume" && reads > 1) ||
        (failure === "http" && reads === 1)
      ) {
        return Response.json({ message: "no session" }, { status: 404 });
      }
      if (failure === "network" && reads === 1) throw new TypeError("socket closed");
      return Response.json([
        {
          info: { role: "assistant", tokens: { input: 100, output: 10 }, cost: 0.1 },
          parts: [
            { type: "step-start" },
            {
              type: "tool",
              tool: "ocra_report_finding",
              state: { status: "completed", input: { title: "first" } },
            },
            ...(failure === "resume"
              ? []
              : [{ type: "tool", tool: "ocra_task_done", state: { status: "error" } }]),
          ],
        },
      ]);
    },
  });
  return { session, counts: () => ({ reads, prompts }) };
}

describe("reading a finished OpenCode session", () => {
  it.each(["http", "network", "persistent", "resume", "none"] as const)(
    "does not send another prompt after the final read (%s)",
    async (mode) => {
      const { session, counts } = scriptedSession(mode);
      const runner = new ChainRunner(
        { standard: ["local/a", "local/b"] },
        {
          task: (model, _spec, signal) =>
            promptSession(
              session,
              {
                title: "t",
                agent: "a",
                model,
                system: "s",
                user: "u",
                tools: {},
                maxSteps: 30,
                toolPrefix: "ocra_",
                resume: { doneTool: "task_done", message: "Finish the review." },
              },
              "ocra_report_finding",
              signal,
            ),
          complete: async () => {
            throw new Error("unexpected completion");
          },
        },
      );
      const events: AgentEvent[] = [];
      for await (const event of runner.runTask(
        {
          taskId: "t",
          reviewer: "security",
          modelTier: "standard",
          systemPrompt: "s",
          userPrompt: "u",
          timeoutMs: 1000,
          context: {
            readFile: async () => undefined,
            readDiff: () => undefined,
            searchCode: async () => [],
          },
        },
        new AbortController().signal,
      ))
        events.push(event);

      const success = mode === "none";
      const recovered = mode !== "persistent";
      // An unfinished first turn allows one continuation. A failed
      // read after that turn can only trigger another read.
      expect(counts()).toEqual(
        mode === "resume" ? { reads: 3, prompts: 2 } : { reads: success ? 1 : 2, prompts: 1 },
      );
      expect(events.filter((e) => e.type === "done" || e.type === "error")).toEqual([
        success
          ? { type: "done", taskId: "t" }
          : {
              type: "error",
              taskId: "t",
              retryable: false,
              error: expect.stringContaining("could not read the finished session"),
            },
      ]);
      expect(events.filter((e) => e.type === "finding").map((e) => e.finding)).toEqual(
        recovered ? [{ title: "first" }] : [],
      );
      expect(events.filter((e) => e.type === "usage")).toMatchObject([
        { inputTokens: recovered ? 100 : 0, costUsd: recovered ? 0.1 : 0 },
      ]);
    },
  );
});
