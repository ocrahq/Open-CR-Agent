import { afterEach, expect, it } from "vitest";
import { capture, deps, removeRepos, repos } from "../../run.fakes.js";
import { run } from "../../run.js";
import { fakeGitHub, fakeGitLab } from "./change-request.fakes.js";
import { signedIn } from "./cloud.fakes.js";

afterEach(removeRepos);

// Both branches independently edit the same test. A diff between the
// tips would suggest that edited test and hide the unchanged one.
it.each([
  { host: "github", priority: true },
  { host: "gitlab", priority: false },
])(
  "matches the $host review range while keeping both platform SHAs (priority: $priority)",
  async ({ host, priority }) => {
    const repository = `https://${host}.com/o/r`;
    const repo = repos.create({ origin: repository });
    repo.commit("sources", {
      ".ocra/config.json": JSON.stringify({ concurrency: 1 }),
      "a.ts": "export const a = 1;",
      "b.ts": "export const b = 1;",
      "z.ts": "export const z = 1;",
    });
    const fork = repo.commit("tests", {
      "edited.test.ts": 'import "./b";',
      "z.test.ts": 'import "./z";',
    });
    const edit = { "edited.test.ts": 'import "./a";' };
    const baseSha = repo.commit("advance main", {
      ...edit,
      "z.test.ts": 'import "./b";',
    });
    repo.git("checkout", "-q", "-b", "topic", fork);
    const headSha = repo.commit("topic", {
      ...edit,
      "a.ts": "export const a = 2;",
      "b.ts": "export const b = 2;",
      "z.ts": "export const z = 2;",
    });
    const api =
      host === "github"
        ? fakeGitHub(baseSha, headSha)
        : fakeGitLab(baseSha, headSha, undefined, fork);
    const choice = { index: 0, confirmations: 2 };
    const { cloud, calls } = signedIn(
      { OCRA_SHARE_TEST_EVIDENCE: "1", ...(priority && { OCRA_FIRST_PASS: "1" }) },
      { settings: {} },
      false,
      {
        "/api/account/salt": () => Response.json({ salt: "5".repeat(64) }),
        "/api/memory": () => Response.json({ entries: [] }),
        "/api/reviews/tests/focus": () => Response.json({ choice }),
      },
    );
    const args =
      host === "github" ? ["--pr", "7", "--repo", "o/r"] : ["--mr", "7", "--project", "o/r"];
    const started: string[][] = [];
    const err = capture();
    const result = await run(
      ["review", ...args, "--reviewers", "correctness"],
      capture(),
      err,
      deps(
        repo.dir,
        async function* (task) {
          yield { type: "done", taskId: task.taskId };
        },
        {
          cloud,
          env: { GITHUB_TOKEN: "t", GITLAB_TOKEN: "t" },
          fetch: api.fetchImpl,
          onEvent(event) {
            if (event.type === "task_started") started.push(event.files);
          },
        },
      ),
    );
    expect(result, err.text()).toBe(0);
    const pull = { repository, headSha, number: 7 };
    const evidence = {
      version: 1,
      baseSha,
      historyDepth: 2,
      suggestions: [{ path: "z.test.ts", via: ["z.ts"] }],
    };
    const focus = calls.find((c) => c.path === "/api/reviews/tests/focus");
    if (priority) {
      expect(focus?.body).toEqual({ ...pull, testEvidence: evidence });
      expect(started[0]).toEqual(["z.ts"]);
    } else {
      expect(focus).toBeUndefined();
    }
    const firstPass = { ...choice, from: 4, tasks: 4, slots: 1 };
    expect(started).toHaveLength(4);
    expect(calls.find((c) => c.path === "/api/reviews")?.body).toMatchObject({
      pullRequest: { ...pull, testEvidence: { ...evidence, ...(priority && { firstPass }) } },
    });
  },
);
