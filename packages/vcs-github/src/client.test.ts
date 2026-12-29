import { describe, expect, it } from "vitest";
import { GitHubApi, GitHubApiError } from "./client.js";

function api(responses: (Response | Error)[]) {
  const calls: string[] = [];
  const waits: number[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    calls.push(init?.method ?? "GET");
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  const client = new GitHubApi(
    { owner: "o", repo: "r" },
    {
      token: "t",
      fetch: fetchImpl,
      sleep: async (ms) => {
        waits.push(ms);
      },
    },
  );
  return { client, calls, waits };
}

const ok = () => new Response("[]", { status: 200 });
const status = (code: number, headers: Record<string, string> = {}, body = "") =>
  new Response(body, { status: code, headers });

describe("GitHubApi retries", () => {
  it("retries reads through outages and connection errors", async () => {
    const { client, calls } = api([status(502), new TypeError("fetch failed"), ok()]);
    expect(await client.listIssueComments(7)).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it("gives up on an outage after five attempts", async () => {
    const { client, calls } = api([...Array.from({ length: 5 }, () => status(503)), ok()]);
    await expect(client.listIssueComments(7)).rejects.toBeInstanceOf(GitHubApiError);
    expect(calls).toHaveLength(5);
  });

  it("never repeats a POST that GitHub may have acted on", async () => {
    const { client, calls } = api([status(502), ok()]);
    await expect(client.createIssueComment(7, "hi")).rejects.toThrow("failed with 502");
    expect(calls).toEqual(["POST"]);
  });

  it("repeats a POST that GitHub refused for its rate limit, waiting as told", async () => {
    const { client, calls, waits } = api([
      status(403, { "retry-after": "7" }, "You have exceeded a secondary rate limit"),
      status(429, { "x-ratelimit-reset": "1000" }),
      new Response("{}", { status: 201 }),
    ]);
    await client.createIssueComment(7, "hi");
    expect(calls).toEqual(["POST", "POST", "POST"]);
    expect(waits[0]).toBe(7_000);
  });
});

describe("GitHubApi responses", () => {
  it("refuses commit ids that git could read as an option", async () => {
    const pr = (sha: string) =>
      new Response(
        JSON.stringify({
          number: 7,
          title: "t",
          body: null,
          html_url: "u",
          user: null,
          base: { sha, ref: "main" },
          head: { sha: "c".repeat(40), ref: "f" },
        }),
        { status: 200 },
      );
    await expect(api([pr("--upload-pack=touch /tmp/x")]).client.getPullRequest(7)).rejects.toThrow(
      "not a commit id",
    );
    await expect(api([pr("b".repeat(40))]).client.getPullRequest(7)).resolves.toMatchObject({
      number: 7,
    });
  });
});

describe("GitHubApi GraphQL", () => {
  const threads = (nodes: unknown[]) =>
    new Response(
      JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes },
            },
          },
        },
      }),
      { status: 200 },
    );

  it("retries a rate limit GraphQL reports in a 200 response", async () => {
    const limited = new Response(
      JSON.stringify({ errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] }),
      { status: 200 },
    );
    const { client, calls } = api([limited, threads([])]);
    expect(await client.listReviewThreads(7)).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("bounds GraphQL retries separately from HTTP retries and refuses partial data", async () => {
    const limited = () =>
      Response.json({
        data: { repository: null },
        errors: [{ message: "partial" }, { type: "RATE_LIMITED", message: "slow down" }],
      });
    const { client, calls, waits } = api([
      status(502),
      limited(),
      limited(),
      limited(),
      threads([]),
    ]);
    const listed = client.listReviewThreads(7);
    await expect(listed).rejects.toBeInstanceOf(GitHubApiError);
    await expect(listed).rejects.toMatchObject({
      code: "VCS_API_FAILED",
      status: 200,
      message: "GitHub GraphQL failed: partial; slow down",
    });
    expect(calls).toEqual(["POST", "POST", "POST", "POST"]);
    expect(waits).toEqual([2_000, 2_000, 4_000]);
  });

  it("validates GitHub's GraphQL error type before deciding to retry", async () => {
    const { client, waits } = api([Response.json({ errors: [{ type: null, message: "bad" }] })]);
    await expect(client.listReviewThreads(7)).rejects.toMatchObject({ name: "ZodError" });
    expect(waits).toEqual([]);
  });

  it("stops waiting out a GraphQL rate limit once the caller aborts", async () => {
    const limited = new Response(
      JSON.stringify({ errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] }),
      { status: 200 },
    );
    const controller = new AbortController();
    const client = new GitHubApi(
      { owner: "o", repo: "r" },
      {
        token: "t",
        fetch: (async () => limited) as unknown as typeof fetch,
        signal: controller.signal,
      },
    );
    const listed = client.listReviewThreads(7).then(
      () => "answered",
      (error: unknown) => (error === controller.signal.reason ? "aborted" : error),
    );
    setTimeout(() => controller.abort(), 20);
    const outcome = await Promise.race([
      listed,
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 500)),
    ]);
    expect(outcome).toBe("aborted");
  });

  it("reads a long thread's latest replies too, without repeating the overlap", async () => {
    const c = (id: string, body: string) => ({
      id,
      body,
      authorAssociation: "MEMBER",
      author: { login: "m" },
    });
    const first = [
      c("1", "marker"),
      ...Array.from({ length: 29 }, (_, i) => c(`${i + 2}`, "chat")),
    ];
    const latest = [c("30", "chat"), c("45", "won't fix")];
    const { client } = api([
      threads([
        {
          id: "T",
          isResolved: false,
          resolvedBy: null,
          comments: { nodes: first },
          latest: { nodes: latest },
        },
      ]),
    ]);
    const [thread] = await client.listReviewThreads(7);
    expect(thread?.comments).toHaveLength(31);
    expect(thread?.comments.at(-1)?.body).toBe("won't fix");
  });
});
