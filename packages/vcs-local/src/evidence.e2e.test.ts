import { join } from "node:path";
import { scratchRepos } from "@open-cr-agent/test-support";
import { afterEach, expect, it } from "vitest";
import { evidenceDiff } from "./evidence.js";

const repos = scratchRepos();
afterEach(repos.removeAll);

it("counts only PR paths and blocks deleted tests and both ends of renames", async () => {
  const repo = repos.create();
  const fork = repo.commit("common", {
    "a.ts": "one\n",
    "gone.test.ts": 'import "./a";',
    "old.test.ts": 'import "./a";',
  });
  const base = repo.commit("main", {
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`extra${i}.ts`, "main"])),
    "a.ts": "one\ntwo\nthree\n",
  });
  repo.git("checkout", "-q", "-b", "topic", fork);
  repo.git("mv", "old.test.ts", "new.test.ts");
  repo.git("rm", "-q", "gone.test.ts");
  const head = repo.commit("topic", { "a.ts": "one\ntwo\n" });
  await expect(evidenceDiff(repo.dir, base, head)).resolves.toMatchObject({
    base: fork,
    changes: [
      { path: "a.ts", delta: 1 },
      { path: "gone.test.ts", delta: -1 },
      { path: "new.test.ts", delta: 1 },
      { path: "old.test.ts", delta: -1 },
    ],
  });
});

it("skips an ambiguous comparison when two branches merged each other independently", async () => {
  const repo = repos.create();
  const fork = repo.commit("common", { "a.ts": "one" });
  const left = repo.commit("left", { "left.ts": "left" });
  repo.git("checkout", "-q", "-b", "topic", fork);
  const right = repo.commit("right", { "right.ts": "right" });
  repo.git("merge", "-q", "--no-edit", left);
  const head = repo.commit("topic", { "a.ts": "two" });
  repo.git("checkout", "-q", "main");
  repo.git("merge", "-q", "--no-edit", right);
  const base = repo.git("rev-parse", "HEAD");
  expect(repo.git("merge-base", "--all", base, head).split("\n").sort()).toEqual(
    [left, right].sort(),
  );
  expect(await evidenceDiff(repo.dir, base, head)).toBeUndefined();
});

it("does not deepen a checkout or diff the tips when only the tips are visible", async () => {
  const repo = repos.create();
  const fork = repo.commit("common", { "a.ts": "one" });
  const base = repo.commit("main", { "b.ts": "main" });
  repo.git("checkout", "-q", "-b", "topic", fork);
  const head = repo.commit("topic", { "a.ts": "two" });
  repo.git("clone", "-q", "--no-local", "--depth=1", "--no-single-branch", ".", "short");
  const short = join(repo.dir, "short");
  expect(await evidenceDiff(short, base, head)).toBeUndefined();
  expect(repo.git("-C", short, "rev-list", "--count", "--all")).toBe("2");
  repo.git("-C", "short", "fetch", "-q", "--deepen=1", "origin");
  expect((await evidenceDiff(short, base, head))?.base).toBe(fork);
});
