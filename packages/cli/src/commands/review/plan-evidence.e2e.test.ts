import type { AgentTaskSpec } from "@open-cr-agent/core";
import { afterEach, expect, it } from "vitest";
import { capture, deps, removeRepos, repos } from "../../run.fakes.js";
import { run } from "../../run.js";
import { cliPlanOutputSchema } from "./plan-schema.js";

afterEach(removeRepos);

const done = async function* (spec: AgentTaskSpec) {
  yield { type: "done" as const, taskId: spec.taskId };
};

it("adds optional local evidence without feeding it to any review task", async () => {
  const repo = repos.create();
  repo.commit("init", {
    "a.ts": "export const a=1;",
    "edge.test.ts": 'import "./a.js";',
    "old.test.ts": "// initial",
  });
  repo.commit("co-change", { "a.ts": "export const a=2;", "old.test.ts": "// second" });
  repo.write("a.ts", "export const a=3;");
  async function plan(...flags: string[]) {
    const out = capture(),
      err = capture();
    expect(
      await run(["review", "--plan", ...flags], out, err, deps(repo.dir, done)),
      err.text(),
    ).toBe(0);
    return out.text();
  }
  const before = JSON.parse(await plan("--format", "json"));
  expect(before.testEvidence).toBeUndefined();
  const result = JSON.parse(await plan("--format", "json", "--test-evidence"));
  cliPlanOutputSchema.parse(result);
  expect(result.tasks).toEqual(before.tasks);
  expect(result.testEvidence.suggestions).toMatchObject([
    { path: "edge.test.ts", via: ["a.ts"], coChanges: 1 },
    { path: "old.test.ts", coChanges: 2 },
  ]);
  const text = await plan("--test-evidence");
  expect(text).toContain("Imports  a.ts");
  expect(text).toContain("no tests run");
  repo.write("edge.test.ts", "// changed");
  expect(
    JSON.parse(await plan("--format", "json", "--test-evidence")).testEvidence.suggestions.map(
      (s: { path: string }) => s.path,
    ),
  ).toEqual(["old.test.ts"]);
});

it("explains a bounded skip without dropping the ordinary plan", async () => {
  const repo = repos.create();
  repo.commit("initial", { "a.ts": "export const x=1;" });
  for (let i = 0; i < 31; i++) repo.write(`file-${i}.ts`, "export const x=1;");
  const out = capture(),
    err = capture();
  expect(
    await run(
      ["review", "--plan", "--test-evidence", "--format", "json"],
      out,
      err,
      deps(repo.dir, done),
    ),
    err.text(),
  ).toBe(0);
  const plan = cliPlanOutputSchema.parse(JSON.parse(out.text()));
  expect(plan.selected.length).toBe(31);
  expect(plan.testEvidence).toMatchObject({ status: "large_change", suggestions: [] });
});

it("estimates a crossing from the diff, not the working copy of the rule", async () => {
  const repo = repos.create();
  repo.commit("base", {
    "a.ts": "export const x=1;\n",
    "limit.test.ts":
      'const files=import.meta.glob("./**/*.{ts,tsx}");\nconst over=src.split("\\n").length > 10;',
  });
  repo.write("a.ts", "export const x=1;\n" + "// extra\n".repeat(10));
  const out = capture(),
    err = capture();
  expect(
    await run(
      ["review", "--plan", "--format", "json", "--test-evidence"],
      out,
      err,
      deps(repo.dir, done),
    ),
    err.text(),
  ).toBe(0);
  const evidence = cliPlanOutputSchema.parse(JSON.parse(out.text())).testEvidence;
  expect(evidence?.suggestions[0]?.pressure).toEqual({ path: "a.ts", lines: 12, limit: 10 });
  expect(evidence?.historyDepth).toBe(1);
});
