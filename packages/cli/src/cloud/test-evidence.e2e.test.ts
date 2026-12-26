import { afterEach, expect, it } from "vitest";
import { removeRepos, repos } from "../run.fakes.js";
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
