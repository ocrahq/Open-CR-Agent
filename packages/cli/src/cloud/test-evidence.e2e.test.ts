import { afterEach, expect, it } from "vitest";
import { removeRepos, repos } from "../run.fakes.js";
import { machine } from "./client.fakes.js";
import { firstPass } from "./first-pass.js";
import type { CloudReview } from "./review.js";
import { sharedTests } from "./test-evidence.js";

afterEach(removeRepos);
it("scopes test paths to the reviewed pair, excludes edits and never sends source", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/sample";
  repo.git("remote", "add", "origin", repository);
  repo.commit("start", {
    "a.ts": "export const a=1",
    "a.test.ts": 'import "./a.js"; // private text',
    "edited.test.ts": 'import "./a.js";',
  });
  repo.commit("together", {
    "a.ts": "export const a=2",
    "a.test.ts": 'import "./a.js"; // changed text',
  });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("pr", { "a.ts": "export const a=3", "edited.test.ts": "// updated" });
  const headSha = repo.git("rev-parse", "HEAD");
  const report = {
    changeRequest: { baseSha, headSha },
    coverage: [{ status: "reviewed" as const, path: "a.ts" }],
  };
  const scope = { root: repo.dir, exclude: [] };
  const e = await sharedTests(report, repository, scope);
  expect(e?.suggestions).toEqual([
    { path: "a.test.ts", via: ["a.ts"], history: { source: "a.ts", commits: 2, lastSharedAgo: 0 } },
  ]);
  expect(
    await sharedTests(report, repository, { ...scope, exclude: ["*.test.ts"] }),
  ).toBeUndefined();
  expect(await sharedTests({ ...report, coverage: [] }, repository, scope)).toBeUndefined();
  expect(await sharedTests(report, "https://github.com/acme/other", scope)).toBeUndefined();
  expect(
    await sharedTests(
      { ...report, changeRequest: { baseSha, headSha: "HEAD" } },
      repository,
      scope,
    ),
  ).toBeUndefined();
});

it("accepts only an index backed by a current import and binds the queue position", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/sample";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", { "a.ts": "export const a=1", "a.test.ts": 'import "./a.js"' });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("pr", { "a.ts": "export const a=2" });
  const headSha = repo.git("rev-parse", "HEAD");
  const { deps } = machine(
    {
      "/api/reviews/tests/focus": [
        Response.json({ choice: { index: 2, confirmations: 2 } }),
        Response.json({ choice: { index: 0, confirmations: 2 } }),
      ],
    },
    {},
  );
  const cloud: CloudReview = { repository, repoHash: "hash", shareFindings: true, memory: [] };
  const select = firstPass(deps, cloud, 5, { root: repo.dir, exclude: [] });
  const input = { baseSha, headSha, paths: ["a.ts"] };
  expect(await select(input)).toBeUndefined();
  const focus = await select(input);
  expect(focus?.source).toBe("a.ts");
  focus?.scheduled(2, 3);
  expect(cloud.schedule?.firstPass).toEqual({ index: 0, confirmations: 2, from: 2, tasks: 3 });
});
