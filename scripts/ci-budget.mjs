// CI's time budgets: reads the jobs of this workflow run from the Actions
// API and fails when a finished job ran or set up longer than its ceiling in
// the budgets file, as it also did in the previous run of the workflow on the
// default branch. Waiting is reported, not judged: it depends on the
// runners, not on the repository. The last job of a run, after all others.
//
//   node scripts/ci-budget.mjs [budgets.json]
//
// Reads GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT
// and GITHUB_TOKEN; appends the table to GITHUB_STEP_SUMMARY when set.
import { appendFileSync, readFileSync } from "node:fs";
import {
  budgetsAt,
  checkBudgets,
  markRepeated,
  previousRun,
  renderBudgets,
  runJobs,
} from "./lib/ci-budget.mjs";

/** @param {string} name */
function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** @param {string[]} argv */
async function main([path = ".github/ci-budgets.json"]) {
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const repository = env("GITHUB_REPOSITORY");
  const token = env("GITHUB_TOKEN");
  const run = `${api}/repos/${repository}/actions/runs/${env("GITHUB_RUN_ID")}`;
  const budgets = JSON.parse(readFileSync(path, "utf8"));
  let rows = checkBudgets(await runJobs(run, Number(env("GITHUB_RUN_ATTEMPT")), token), budgets);
  if (rows.some((r) => r.over.length > 0)) {
    const previous = await previousRun(api, repository, env("GITHUB_RUN_ID"), token);
    const before = previous
      ? checkBudgets(
          await runJobs(previous.url, previous.attempt, token),
          (await budgetsAt(api, repository, path, previous.sha, token)) ?? budgets,
        )
      : [];
    rows = markRepeated(rows, before);
  }
  const table = renderBudgets(rows);
  process.stdout.write(table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
  const repeated = rows.filter((r) => r.repeated?.length);
  for (const r of repeated) process.stderr.write(`${r.name}: ${r.repeated?.join(", ")}\n`);
  return repeated.length > 0 ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
