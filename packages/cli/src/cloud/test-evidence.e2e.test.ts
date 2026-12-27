import * as local from "@open-cr-agent/vcs-local/internal";
import { afterEach, expect, it, vi } from "vitest";
import { removeRepos, repos } from "../run.fakes.js";
import { machine } from "./client.fakes.js";
import { firstPass } from "./first-pass.js";
import type { CloudReview } from "./review.js";
import { sharedTests } from "./test-evidence.js";

afterEach(removeRepos);
afterEach(() => {
  vi.restoreAllMocks();
});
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
  focus?.scheduled(2, 3, 1);
  expect(cloud.schedule?.firstPass).toEqual({
    index: 0,
    confirmations: 2,
    from: 2,
    tasks: 3,
    slots: 1,
  });
});

it("reuses only the same run projection and rechecks the origin even on a hit", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/one";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", {
    "a.ts": "export const a=1",
    "t.test.ts": 'import "./a"',
    "b.ts": "export const b=1",
  });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("head", { "a.ts": "export const a=3", "b.ts": "export const b=4" });
  const headSha = repo.git("rev-parse", "HEAD");
  const changeRequest = { headSha, baseSha };
  const scope = { root: repo.dir, exclude: [] };
  const cache = {};
  const coverage = ["a.ts", "b.ts"].map((path) => ({ path, status: "reviewed" as const }));
  const plan = await sharedTests({ changeRequest, coverage }, repository, scope, cache);
  expect(plan?.suggestions[0]?.path).toBe("t.test.ts");
  expect(
    await sharedTests(
      { changeRequest, coverage: [...coverage].reverse() },
      repository,
      scope,
      cache,
    ),
  ).toBe(plan);
  const partial = await sharedTests(
    { changeRequest, coverage: coverage.slice(1) },
    repository,
    scope,
    cache,
  );
  expect(partial?.suggestions[0]?.via).toBeUndefined();
  expect(partial?.suggestions[0]?.history?.source).toBe("b.ts");
  expect(
    await sharedTests(
      { changeRequest, coverage },
      repository,
      { ...scope, exclude: ["t.test.ts"] },
      cache,
    ),
  ).toBeUndefined();
  expect(
    await sharedTests(
      { changeRequest: { baseSha, headSha: baseSha }, coverage },
      repository,
      scope,
      cache,
    ),
  ).toBeUndefined();
  repo.git("remote", "set-url", "origin", `${repository}-other`);
  expect(await sharedTests({ changeRequest, coverage }, repository, scope, cache)).toBeUndefined();
});

it("does not spend the tree budget on excluded paths", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/large";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", {
    "a.ts": "export const a=1",
    "a.test.ts": 'import "./a.js"',
    "vendor/fixture.ts": ".".repeat(32 * 1024 * 1024),
  });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("head", { "a.ts": "export const a=3" });
  const headSha = repo.git("rev-parse", "HEAD");
  const review = {
    changeRequest: { baseSha, headSha },
    coverage: [{ path: "a.ts", status: "reviewed" as const }],
  };
  const scope = { root: repo.dir, exclude: [] };
  const cache = {};
  const scan = vi.spyOn(local, "evidenceSnapshot");
  expect(await sharedTests(review, repository, scope, cache)).toBeUndefined();
  expect(await sharedTests(review, repository, scope, cache)).toBeUndefined();
  expect(scan).toHaveBeenCalledTimes(1);
  expect(await sharedTests(review, repository, scope, {})).toBeUndefined();
  expect(scan).toHaveBeenCalledTimes(2);
  const plan = await sharedTests(review, repository, { ...scope, exclude: ["vendor/**"] }, cache);
  expect(plan?.suggestions[0]?.path).toBe("a.test.ts");
});

it("batches the base line counts without changing which file is nearest the limit", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/limits";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", {
    "a.ts": "// a\n",
    "b.ts": "// b\n".repeat(7),
    "guard.test.ts":
      'const files=import.meta.glob("./**/*.{ts,tsx}");\nconst over=src.split("\\n").length > 10;',
  });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("pr", { "a.ts": "// a\n".repeat(3), "b.ts": "// b\n".repeat(9) });
  const headSha = repo.git("rev-parse", "HEAD");
  const coverage = ["a.ts", "b.ts"].map((path) => ({ path, status: "reviewed" as const }));
  const e = await sharedTests({ changeRequest: { baseSha, headSha }, coverage }, repository, {
    root: repo.dir,
    exclude: [],
  });
  expect(e?.suggestions[0]?.rule).toMatchObject({ source: "b.ts", lines: 10, limit: 10 });
});

it("charges long skipped grep rows against the limit but still finds following imports", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/dense";
  repo.git("remote", "add", "origin", repository);
  const row = `export const a='${"a".repeat(160000)}';\n`;
  repo.commit("base", {
    "a.ts": "export const a=1",
    "a.test.ts": `${row}import "./a.js"`,
    "vendor/fixture.ts": row.repeat(53),
  });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("pr", { "a.ts": "export const a=2" });
  const review = {
    changeRequest: { baseSha, headSha: repo.git("rev-parse", "HEAD") },
    coverage: [{ path: "a.ts", status: "reviewed" as const }],
  };
  const scope = { root: repo.dir, exclude: [] };
  const scan = vi.spyOn(local, "evidenceSnapshot"),
    cache = {};
  expect(await sharedTests(review, repository, scope, cache)).toBeUndefined();
  expect(await sharedTests(review, repository, scope, cache)).toBeUndefined();
  expect(scan).toHaveBeenCalledTimes(1);
  const plan = await sharedTests(review, repository, { ...scope, exclude: ["vendor/**"] }, cache);
  expect(plan?.suggestions[0]?.via).toEqual(["a.ts"]);
});

it("retries timeouts and transient Git failures even when messages resemble a limit", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/retry";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", { "a.ts": "export const a=1", "a.test.ts": 'import "./a.js"' });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("pr", { "a.ts": "export const a=2" });
  const review = {
    changeRequest: { baseSha, headSha: repo.git("rev-parse", "HEAD") },
    coverage: [{ path: "a.ts", status: "reviewed" as const }],
  };
  const scope = { root: repo.dir, exclude: [] };
  const cache = {};
  const scan = vi
    .spyOn(local, "evidenceSnapshot")
    .mockRejectedValueOnce(new Error("Evidence timeout"))
    .mockRejectedValueOnce(new Error("Evidence limit"));
  expect(await sharedTests(review, repository, scope, cache)).toBeUndefined();
  expect(await sharedTests(review, repository, scope, cache)).toBeUndefined();
  expect((await sharedTests(review, repository, scope, cache))?.suggestions[0]?.via).toEqual([
    "a.ts",
  ]);
  expect(scan).toHaveBeenCalledTimes(3);
});

it("skips an oversized diff only while the revision pair is unchanged", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/many";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", { "a.ts": "export const a=1", "a.test.ts": 'import "./a.js"' });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("small", { "a.ts": "export const a=2" });
  const small = repo.git("rev-parse", "HEAD");
  repo.commit(
    "large",
    Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}.ts`, "// test"])),
  );
  const large = repo.git("rev-parse", "HEAD");
  const cache = {};
  const scan = vi.spyOn(local, "evidenceDiff");
  const read = (headSha: string) =>
    sharedTests(
      {
        changeRequest: { baseSha, headSha },
        coverage: [{ path: "a.ts", status: "reviewed" }],
      },
      repository,
      { root: repo.dir, exclude: [] },
      cache,
    );
  expect(await read(large)).toBeUndefined();
  expect(await read(large)).toBeUndefined();
  expect(scan).toHaveBeenCalledTimes(1);
  expect((await read(small))?.suggestions[0]?.via).toEqual(["a.ts"]);
  expect(scan).toHaveBeenCalledTimes(2);
});

it("finds indented imports after long blank runs within the normal scan budget", async () => {
  const repo = repos.create(),
    repository = "https://github.com/acme/blank";
  repo.git("remote", "add", "origin", repository);
  repo.commit("base", {
    "a.ts": "export const a=1",
    "a.test.ts": `${"\n".repeat(100000)} \t\r\v\fimport "./a.js"\n`,
  });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("pr", { "a.ts": "export const a=2" });
  const review = {
    changeRequest: { baseSha, headSha: repo.git("rev-parse", "HEAD") },
    coverage: [{ path: "a.ts", status: "reviewed" as const }],
  };
  const evidence = await sharedTests(review, repository, { root: repo.dir, exclude: [] });
  expect(evidence?.suggestions[0]?.via).toEqual(["a.ts"]);
});

it("does not invent co-edits at a shallow boundary and keeps real imports", async () => {
  const repo = repos.create();
  const repository = "https://github.com/acme/shallow";
  repo.commit("source", { "a.ts": "export const a=1" });
  repo.commit("tests", { "b.test.ts": "// unrelated", "a.test.ts": 'import "./a.js"' });
  repo.commit("docs", { "notes.md": "notes" });
  const baseSha = repo.git("rev-parse", "HEAD");
  repo.commit("change", { "a.ts": "export const a=2" });
  const headSha = repo.git("rev-parse", "HEAD");
  repo.git("clone", "--no-local", "--depth=2", ".", "short");
  repo.git("-C", "short", "remote", "set-url", "origin", repository);
  const plan = await sharedTests(
    { changeRequest: { baseSha, headSha }, coverage: [{ path: "a.ts", status: "reviewed" }] },
    repository,
    { root: `${repo.dir}/short`, exclude: [] },
  );
  expect(plan?.suggestions).toEqual([{ path: "a.test.ts", via: ["a.ts"] }]);
  expect(plan?.historyDepth).toBe(0);
});
