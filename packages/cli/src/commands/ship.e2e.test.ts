import { readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentRuntime,
  ChainRunner,
  emptyUsage,
  MAX_AGENT_STEPS,
  type OcraPlugin,
} from "@open-cr-agent/core";
import { type ScratchRepo, scratchRepos } from "@open-cr-agent/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capture, type Script } from "../run.fakes.js";
import type { ReviewDeps } from "./review/deps.js";
import { BUILTIN_PLUGINS } from "./review.js";
import { holdWatch } from "./ship/watches.js";
import { shipCommand } from "./ship.js";

const repos = scratchRepos("ocra-ship-");
let config: string;

beforeEach(async () => {
  config = await mkdtemp(join(tmpdir(), "ocra-ship-config-"));
});

afterEach(async () => {
  repos.removeAll();
  await rm(config, { recursive: true, force: true });
});

function clone(): ScratchRepo {
  const remote = join(repos.create().dir, "remote.git");
  const r = repos.create();
  r.git("init", "-q", "--bare", "-b", "main", remote);
  r.git("remote", "add", "origin", remote);
  r.commit("base", { "app.ts": "export const limit = 10;\n" });
  r.git("push", "-q", "origin", "main");
  r.git("fetch", "-q", "origin");
  return r;
}

function branchWithChange() {
  const r = clone();
  const base = r.git("rev-parse", "main");
  r.git("switch", "-q", "-c", "feat/a");
  const head = r.commit("feat: a", { "app.ts": "export const retries = -1;\n" });
  return { r, base, head };
}

// No model runs in these: each ends before the review.
async function ocra(r: ScratchRepo, ...argv: string[]) {
  const out = capture();
  const err = capture();
  const deps = {
    cwd: r.dir,
    env: { GITHUB_TOKEN: "ghs_secret", XDG_CONFIG_HOME: config, APPDATA: config },
    fetch: (async () => Response.json([])) as typeof fetch,
    now: () => 0,
  } as unknown as ReviewDeps;
  const code = await shipCommand(argv, { out, err }, deps).catch((error: Error) => {
    err.write(error.message);
    return 2;
  });
  return { code, out: out.text(), err: err.text() };
}

function runtimePlugin(script: Script, complete?: AgentRuntime["complete"]): OcraPlugin {
  return {
    name: "runtime-opencode",
    configure(ctx) {
      ctx.registerRuntime("opencode", () => ({
        name: "fake",
        runTask: (spec) => script(spec),
        ...(complete ? { complete } : {}),
      }));
    },
  };
}

function reviewingDeps(r: ScratchRepo, runtime: OcraPlugin, fetchImpl: typeof fetch): ReviewDeps {
  return {
    cwd: r.dir,
    env: { GITHUB_TOKEN: "ghs_secret", XDG_CONFIG_HOME: config, APPDATA: config },
    builtinPlugins: BUILTIN_PLUGINS,
    runtimes: { opencode: async () => runtime },
    now: Date.now,
    heartbeatMs: 60_000,
    fetch: fetchImpl,
  };
}

async function shipReviewing(
  r: ScratchRepo,
  runtime: OcraPlugin,
  github: { fetchImpl: typeof fetch; calls: { method: string; path: string; body?: unknown }[] },
) {
  const out = capture();
  const err = capture();
  const code = await shipCommand(
    ["--repo", "o/r", "--yes"],
    { out, err },
    reviewingDeps(r, runtime, github.fetchImpl),
  );
  return { code, out: out.text(), err: err.text(), calls: github.calls };
}

function pull(base: string, head: string) {
  return {
    number: 7,
    state: "open",
    merged_at: null,
    title: "feat: a",
    body: "",
    html_url: "https://github.com/o/r/pull/7",
    user: { login: "author" },
    head: { ref: "feat/a", sha: head },
    base: { ref: "main", sha: base },
  };
}

// The API ocra ship needs to open the draft. Every call is recorded for the
// no-push/no-open checks.
function fakeGitHub(base: string, head: string) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let opened = false;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = url.replace("https://api.github.com/repos/o/r", "");
    const method = init?.method ?? "GET";
    calls.push({ method, path, ...(init?.body ? { body: JSON.parse(init.body as string) } : {}) });
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (method === "GET" && path.startsWith("/pulls?")) {
      return json(opened ? [pull(base, head)] : []);
    }
    if (method === "POST" && path === "/pulls") {
      opened = true;
      return json(pull(base, head), 201);
    }
    if (method === "GET" && path === "/pulls/7") return json(pull(base, head));
    if (method === "GET" && path.startsWith("/issues/7/comments")) return json([]);
    if (url.endsWith("/graphql")) {
      const query = (JSON.parse(init?.body as string) as { query: string }).query;
      if (query.includes("reviewThreads")) {
        return json({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [],
                },
              },
            },
          },
        });
      }
      if (query.includes("closingIssuesReferences")) {
        return json({
          data: {
            repository: {
              pullRequest: {
                headRefName: "feat/a",
                closingIssuesReferences: { nodes: [] },
              },
            },
          },
        });
      }
      return json({ data: { node: { editor: null } } });
    }
    return json({});
  }) as typeof fetch;
  return { calls, fetchImpl };
}

// A live process already watches the pull request, so these tests end after
// the push/open step they exercise rather than running the minute-long watch.
async function watchAlreadyHeld(r: ScratchRepo): Promise<void> {
  const env = { XDG_CONFIG_HOME: config, APPDATA: config };
  const held = await holdWatch(env, {
    root: r.git("rev-parse", "--show-toplevel"),
    number: 7,
    label: "#7",
    branch: "feat/a",
    startedAt: 0,
  });
  if ("heldBy" in held) throw new Error("the test watch is already held");
  const dir = join(config, "ocra", "ship");
  const name = readdirSync(dir).find((n) => n.endsWith(".json"));
  if (!name) throw new Error("the test watch was not written");
  const file = join(dir, name);
  const watch = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  await writeFile(file, JSON.stringify({ ...watch, pid: process.ppid }));
}

function pushedBranch(r: ScratchRepo): string {
  return r.git("ls-remote", "--heads", "origin", "refs/heads/feat/a");
}

function openedPulls(calls: { method: string; path: string }[]) {
  return calls.filter((c) => c.method === "POST" && c.path === "/pulls");
}

describe("ocra ship", () => {
  it("asks for --yes where no terminal can take Esc", async () => {
    const r = clone();
    expect((await ocra(r, "--repo", "o/r")).err).toContain("pass --yes");
  });

  it("works only on a branch of its own, with commits and no changes of the author's", async () => {
    const r = clone();
    expect((await ocra(r, "--repo", "o/r", "--yes")).err).toContain("not on main");
    r.git("switch", "-q", "-c", "feat/a");
    const nothing = await ocra(r, "--repo", "o/r", "--yes");
    expect(nothing).toMatchObject({ code: 0 });
    expect(nothing.out).toContain("Nothing to ship: feat/a has no commits on top of main.");
    r.commit("feat: a", { "a.ts": "a\n" });
    r.write("app.ts", "changed\n");
    expect((await ocra(r, "--repo", "o/r", "--yes")).err).toContain(
      "Commit or stash your changes first",
    );
  });

  it("says when no watch runs here to stop", async () => {
    const r = clone();
    expect((await ocra(r, "stop")).out).toBe("No ocra ship is watching here.\n");
    expect((await ocra(r, "stop", "7", "8")).err).toContain("Too many arguments");
  });

  it("stops before fixing or pushing when no review task completes", async () => {
    const { r, base, head } = branchWithChange();
    const github = fakeGitHub(base, head);
    const broken: Script = async function* () {
      yield* [];
      throw new Error("overloaded");
    };

    await watchAlreadyHeld(r);

    const result = await shipReviewing(r, runtimePlugin(broken), github);

    expect(result.code).toBe(2);
    expect(result.err).toContain("No review task completed");
    expect(result.out).not.toContain("✓ Reviewed your changes");
    expect(result.out).toContain("Ship needs a complete review");
    expect(r.git("rev-parse", "HEAD")).toBe(head);
    expect(pushedBranch(r)).toBe("");
    expect(openedPulls(result.calls)).toEqual([]);
  });

  it("stops before fixing or pushing when the review is partly reviewed", async () => {
    const { r, base, head } = branchWithChange();
    const github = fakeGitHub(base, head);
    const completions: (string | undefined)[] = [];
    const chains = new ChainRunner(
      { top: ["p/m"], standard: ["p/m"], light: ["p/m"] },
      {
        task: async () => ({
          findings: [
            {
              category: "correctness",
              severity: "warning",
              file: "app.ts",
              existingCode: "export const retries = -1;",
              title: "Negative retries",
              body: "Never retries.",
              evidence: [],
            },
          ],
          steps: MAX_AGENT_STEPS,
          toolCalls: Array.from({ length: MAX_AGENT_STEPS }, () => "read_file"),
          text: "",
          atStepCap: true as const,
          usage: emptyUsage(),
        }),
        complete: async (_model, request) => {
          completions.push(request.agent);
          const answers: Record<string, unknown> = {
            fixer: [{ index: 0, replacement: "export const retries = 3;" }],
          };
          return {
            findings: [],
            steps: 1,
            toolCalls: [],
            text: JSON.stringify(answers[request.agent ?? ""] ?? {}),
            usage: emptyUsage(),
          };
        },
      },
    );
    const runtime = runtimePlugin(
      (spec) => chains.runTask(spec, new AbortController().signal),
      (request, signal) => chains.complete(request, signal),
    );

    await watchAlreadyHeld(r);

    const result = await shipReviewing(r, runtime, github);

    expect(result.code).toBe(3);
    expect(result.err).toContain("only partly reviewed");
    expect(result.out).not.toContain("✓ Reviewed your changes");
    expect(result.out).toContain("Ship needs a complete review");
    expect(completions).not.toContain("fixer");
    expect(r.git("rev-parse", "HEAD")).toBe(head);
    expect(pushedBranch(r)).toBe("");
    expect(openedPulls(result.calls)).toEqual([]);
  });

  it("pushes and opens a draft when the review is complete", async () => {
    const { r, base, head } = branchWithChange();
    const github = fakeGitHub(base, head);
    const clean: Script = async function* (spec) {
      yield { type: "done", taskId: spec.taskId };
    };

    await watchAlreadyHeld(r);

    const result = await shipReviewing(r, runtimePlugin(clean), github);

    expect(result.code).toBe(0);
    expect(result.out).toContain("✓ Reviewed your changes");
    expect(result.out).toContain("✓ Opened #7 (draft)");
    expect(pushedBranch(r)).not.toBe("");
    expect(openedPulls(result.calls)).toHaveLength(1);
    expect(openedPulls(result.calls)[0]).toMatchObject({
      body: { head: "feat/a", base: "main", draft: true },
    });
  });
});
