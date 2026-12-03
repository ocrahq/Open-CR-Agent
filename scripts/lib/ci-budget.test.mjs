import { describe, expect, it, vi } from "vitest";
import {
  budgetsAt,
  ceiling,
  checkBudgets,
  markRepeated,
  previousRun,
  renderBudgets,
  runJobs,
} from "./ci-budget.mjs";

const BUDGETS = { setup: { platforms: 40, "*": 15 }, running: { "node-matrix": 90, "*": 30 } };

/**
 * A job created at 0 s, started at `start` s, finished at `end` s, whose
 * setup steps took `setup` s.
 * @param {string} name
 * @param {{ start?: number, end: number, setup?: number, conclusion?: string | null }} times
 */
function job(name, { start = 2, end, setup = 5, conclusion = "success" }) {
  const at = (/** @type {number} */ s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
  return {
    name,
    run_attempt: 1,
    conclusion,
    created_at: at(0),
    started_at: at(start),
    completed_at: at(end),
    steps: [
      { name: "Set up job", started_at: at(start), completed_at: at(start + 1) },
      {
        name: "Run ./.github/actions/setup",
        started_at: at(start + 1),
        completed_at: at(start + setup),
      },
      { name: "Run npm test", started_at: at(start + setup), completed_at: at(end) },
    ],
  };
}

describe("checkBudgets", () => {
  it("reads all pages and keeps a prior overrun when only the budget job is retried", async () => {
    const { run_attempt: _attempt, ...verify } = job("verify", { end: 82 });
    const budget = job("budget / budget", { end: 9, conclusion: "failure" });
    const retry = { ...budget, run_attempt: 2, conclusion: null, completed_at: null };
    const run = "https://api.example/repos/owner/repo/actions/runs/42";
    const first = `${run}/attempts/1/jobs?per_page=100&page=`;
    const second = `${run}/attempts/2/jobs?per_page=100&page=1`;
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { jobs: [budget] },
          {
            headers: { link: `<${first}2>; rel="next"` },
          },
        ),
      )
      .mockResolvedValueOnce(Response.json({ jobs: [verify] }))
      .mockResolvedValueOnce(Response.json({ jobs: [retry] }));
    const jobs = await runJobs(run, 2, "test-token", request);
    expect(request.mock.calls.map(([url]) => url)).toEqual([`${first}1`, `${first}2`, second]);
    expect(checkBudgets(jobs, BUDGETS)).toEqual([
      {
        name: "verify",
        waiting: 2,
        setup: 5,
        running: 75,
        budget: 30,
        over: ["running 75 s > 30 s"],
      },
    ]);
  });

  it("replaces only the rerun matrix leg, regardless of API order", () => {
    const old = job("node-matrix (24)", { end: 99, conclusion: "failure" });
    const other = job("node-matrix (22)", { end: 98 });
    const retry = { ...job(old.name, { start: 110, end: 125 }), run_attempt: 2 };
    const rows = checkBudgets([retry, other, old], BUDGETS);
    expect(rows.map((r) => [r.name, r.running, r.over])).toEqual([
      [retry.name, 10, []],
      [other.name, 91, ["running 91 s > 90 s"]],
    ]);
  });

  it("uses the original timing when GitHub copies a job into a later attempt", () => {
    const original = job("verify", { end: 82 });
    const copy = { ...original, run_attempt: 2, created_at: "2026-01-01T00:20:00.000Z" };
    expect(checkBudgets([copy, original], BUDGETS)).toEqual(checkBudgets([original], BUDGETS));
  });

  it("passes jobs within their ceilings and reports waiting without judging it", () => {
    const [row] = checkBudgets([job("verify", { start: 40, end: 60 })], BUDGETS);
    expect(row).toEqual({
      name: "verify",
      waiting: 40,
      setup: 5,
      running: 15,
      budget: 30,
      over: [],
    });
  });

  it("fails a job that ran longer than its ceiling, matched without the matrix suffix", () => {
    const [row] = checkBudgets([job("node-matrix (24)", { end: 98 })], BUDGETS);
    expect(row?.budget).toBe(90);
    expect(row?.over).toEqual(["running 91 s > 90 s"]);
  });

  it("fails a job whose setup took longer than the setup ceiling", () => {
    const [row] = checkBudgets([job("commits", { end: 22, setup: 16 })], BUDGETS);
    expect(row?.over).toEqual(["setup 16 s > 15 s"]);
  });

  it("leaves the setup's time out of running", () => {
    const [row] = checkBudgets([job("verify", { end: 45, setup: 14 })], BUDGETS);
    expect(row?.running).toBe(29);
    expect(row?.over).toEqual([]);
  });

  it("counts a plain npm ci step as setup", () => {
    const plain = job("verify", { end: 22, setup: 16 });
    const [, install] = plain.steps;
    if (install) install.name = "Run npm ci";
    const [row] = checkBudgets([plain], BUDGETS);
    expect(row?.setup).toBe(16);
    expect(row?.over).toEqual(["setup 16 s > 15 s"]);
  });

  it("judges failed jobs too, and leaves out skipped, cancelled and unfinished ones", () => {
    const rows = checkBudgets(
      [
        job("a", { end: 40, conclusion: "failure" }),
        job("b", { end: 40, conclusion: "skipped" }),
        job("c", { end: 40, conclusion: "cancelled" }),
        job("budget", { end: 40, conclusion: null }),
      ],
      BUDGETS,
    );
    expect(rows.map((r) => [r.name, r.over.length])).toEqual([["a", 1]]);
  });
});

describe("ceiling", () => {
  it("takes the job's own ceiling before the default", () => {
    expect(ceiling(BUDGETS.setup, "platforms (windows-latest)")).toBe(40);
    expect(ceiling(BUDGETS.setup, "verify")).toBe(15);
  });

  it("takes a matrix leg's own ceiling before its job's", () => {
    const setup = { "platforms (windows-latest)": 75, platforms: 40, "*": 15 };
    expect(ceiling(setup, "platforms (windows-latest)")).toBe(75);
    expect(ceiling(setup, "platforms (macos-latest)")).toBe(40);
  });

  it("refuses a job no ceiling covers", () => {
    expect(() => ceiling({}, "image")).toThrow(/no ceiling/);
  });
});

describe("markRepeated", () => {
  const rows = (/** @type {number} */ end, setup = 5) =>
    checkBudgets([job("verify", { end, setup })], BUDGETS);

  it("keeps an overrun the previous run had too, of the same kind", () => {
    expect(markRepeated(rows(40), rows(45))[0]?.repeated).toEqual(["running 33 s > 30 s"]);
  });

  it("lets an overrun pass when the previous run was within its ceiling, over in another way, or had no such job", () => {
    expect(markRepeated(rows(40), rows(30))[0]?.repeated).toEqual([]);
    expect(markRepeated(rows(40), rows(30, 20))[0]?.repeated).toEqual([]);
    expect(markRepeated(rows(40), [])[0]?.repeated).toEqual([]);
  });
});

describe("previousRun", () => {
  const api = "https://api.example";
  const repo = `${api}/repos/owner/repo`;
  const current = { id: 42, workflow_id: 7, created_at: "2026-01-02T00:00:00Z" };
  /** @param {(url: URL) => Response} list */
  const lookup = (list) =>
    previousRun(api, "owner/repo", "42", "test-token", async (input) => {
      const url = new URL(String(input));
      if (url.href === `${repo}/actions/runs/42`) return Response.json(current);
      if (url.href === repo) return Response.json({ default_branch: "main" });
      expect(url.pathname).toBe("/repos/owner/repo/actions/workflows/7/runs");
      expect(url.searchParams.get("branch")).toBe("main");
      expect(url.searchParams.get("status")).toBe("completed");
      return list(url);
    });

  it("finds an old rerun's chronological predecessor beyond the first page", async () => {
    const runs = [
      ...Array.from({ length: 101 }, (_, id) => ({
        id: 200 + id,
        created_at: "2026-01-03T00:00:00Z",
      })),
      current,
      { id: 43, created_at: current.created_at },
      ...Array.from({ length: 100 }, (_, id) => ({
        id: 100 + id,
        created_at: "2025-12-31T00:00:00Z",
      })),
      { id: 41, run_attempt: 2, created_at: "2026-01-01T00:00:00Z", head_sha: "b" },
    ];
    const previous = await lookup((url) => {
      const query = url.searchParams;
      const size = Number(query.get("per_page"));
      const start = (Number(query.get("page") ?? 1) - 1) * size;
      const matches =
        query.get("created") === `<${current.created_at}`
          ? runs.filter((r) => r.created_at < current.created_at)
          : runs;
      return Response.json(
        { total_count: matches.length, workflow_runs: matches.slice(start, start + size) },
        { headers: start + size < matches.length ? { link: '<next>; rel="next"' } : {} },
      );
    });
    expect(previous).toEqual({
      url: `${repo}/actions/runs/41`,
      attempt: 2,
      sha: "b",
    });
  });

  it("narrows a capped search to the seconds that could hold a closer run", async () => {
    const older = { id: 40, run_attempt: 1, created_at: "2025-12-31T00:00:00Z", head_sha: "a" };
    const closer = { id: 41, run_attempt: 2, created_at: "2026-01-01T23:59:59Z", head_sha: "b" };
    const previous = await lookup(({ searchParams }) => {
      const created = searchParams.get("created");
      if (created === `<${current.created_at}`) {
        return Response.json({ total_count: 1001, workflow_runs: [older] });
      }
      expect(created).toBe("2025-12-31T00:00:01Z..2026-01-01T23:59:59Z");
      expect(searchParams.get("page")).toBe("1");
      return Response.json({ total_count: 1, workflow_runs: [closer] });
    });
    expect(previous).toEqual({ url: `${repo}/actions/runs/41`, attempt: 2, sha: "b" });
  });

  it("returns null when no completed run predates this one", async () => {
    expect(await lookup(() => Response.json({ total_count: 0, workflow_runs: [] }))).toBeNull();
  });

  it("reads the budgets file as it stood at that run's commit, and none where it had none", async () => {
    const at = vi.fn(async (/** @type {string | URL | Request} */ input) =>
      String(input).endsWith("?ref=b")
        ? Response.json(BUDGETS)
        : new Response(null, { status: 404 }),
    );
    expect(await budgetsAt(api, "owner/repo", ".github/ci-budgets.json", "b", "t", at)).toEqual(
      BUDGETS,
    );
    expect(String(at.mock.calls[0]?.[0])).toBe(`${repo}/contents/.github/ci-budgets.json?ref=b`);
    expect(await budgetsAt(api, "owner/repo", ".github/ci-budgets.json", "a", "t", at)).toBeNull();
  });
});

describe("renderBudgets", () => {
  it("is a Markdown table with one row per job", () => {
    const table = renderBudgets(checkBudgets([job("node-matrix (24)", { end: 98 })], BUDGETS));
    expect(table).toContain(
      "| node-matrix (24) | 2 s | 5 s | 91 s | 90 s | over once: running 91 s > 90 s |",
    );
  });

  it("says which overruns the last run had too", () => {
    const now = checkBudgets([job("verify", { end: 60, setup: 20 })], BUDGETS);
    const before = checkBudgets([job("verify", { end: 40 })], BUDGETS);
    expect(renderBudgets(markRepeated(now, before))).toContain(
      "| over, as in the last run: running 38 s > 30 s; over once: setup 20 s > 15 s |",
    );
  });
});
