// CI's time budgets (scripts/ci-budget.mjs): each finished job of a run
// against its ceiling in the budgets file, and against the previous run.

/**
 * A job as the Actions API lists it, tagged with the attempt it was listed for.
 * @typedef {object} Job
 * @property {string} name
 * @property {number} run_attempt
 * @property {string | null} conclusion
 * @property {string} created_at
 * @property {string | null} started_at
 * @property {string | null} completed_at
 * @property {{ name: string, started_at: string | null, completed_at: string | null }[]} [steps]
 */

/**
 * Ceilings in seconds, keyed by job name without its matrix suffix
 * ("node-matrix" for "node-matrix (24)"); "*" covers the rest.
 * @typedef {Record<string, number>} Ceilings
 * @typedef {{ setup: Ceilings, running: Ceilings }} Budgets
 */

/**
 * @typedef {object} Row
 * @property {string} name
 * @property {number} waiting
 * @property {number} setup
 * @property {number} running
 * @property {number} budget
 * @property {string[]} over
 * @property {string[]} [repeated] The overruns the previous run on the default branch had too.
 */

// The steps that make the machine ready: the runner's own, the checkout and
// Node with the dependencies, through the setup action or `npm ci`.
const SETUP_STEP =
  /^(Set up job|Initialize containers|Run actions\/checkout|Run actions\/setup-node|Run \.\/\.github\/actions\/setup|Run npm ci\b)/;
const FINISHED = new Set(["success", "failure"]);

/** @param {string} url @param {string} token @param {typeof fetch} request */
async function get(url, token, request) {
  const response = await request(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

/** @param {string} run @param {number} lastAttempt @param {string} token @param {typeof fetch} request */
export async function runJobs(run, lastAttempt, token, request = fetch) {
  if (!Number.isSafeInteger(lastAttempt) || lastAttempt < 1) throw new Error("invalid run attempt");
  /** @type {Job[]} */
  const jobs = [];
  for (let attempt = 1; attempt <= lastAttempt; attempt++) {
    for (let page = 1; ; page++) {
      const url = `${run}/attempts/${attempt}/jobs?per_page=100&page=${page}`;
      const response = await get(url, token, request);
      const body = /** @type {{ jobs: Omit<Job, "run_attempt">[] }} */ (await response.json());
      for (const job of body.jobs) jobs.push({ ...job, run_attempt: attempt });
      if (!response.headers.get("link")?.includes('rel="next"')) break;
    }
  }
  return jobs;
}

/** @param {Job} job */
const executionKey = (job) =>
  JSON.stringify([job.name, job.conclusion, job.started_at, job.completed_at]);

/** @param {readonly Job[]} jobs */
function latestExecutions(jobs) {
  /** @type {Map<string, number>} */
  const latest = new Map();
  /** @type {Map<string, Job>} */
  const originals = new Map();
  for (const job of jobs) {
    latest.set(job.name, Math.max(latest.get(job.name) ?? 0, job.run_attempt));
    if (job.started_at && job.created_at <= job.started_at) originals.set(executionKey(job), job);
  }
  return jobs
    .filter((job) => job.run_attempt === latest.get(job.name))
    .map((job) =>
      // A carried-forward job can be re-created with its original start and end.
      job.started_at && job.created_at > job.started_at
        ? (originals.get(executionKey(job)) ?? job)
        : job,
    );
}

/** @param {string | null} from @param {string | null} to */
const seconds = (from, to) => (from && to ? (Date.parse(to) - Date.parse(from)) / 1000 : 0);

/** @param {Ceilings} ceilings @param {string} name */
export function ceiling(ceilings, name) {
  const value = ceilings[name] ?? ceilings[name.replace(/ \(.*\)$/, "")] ?? ceilings["*"];
  if (value === undefined) throw new Error(`no ceiling for job "${name}" and no "*"`);
  return value;
}

/**
 * @param {readonly Job[]} jobs
 * @param {Budgets} budgets
 * @returns {Row[]}
 */
export function checkBudgets(jobs, budgets) {
  return latestExecutions(jobs)
    .filter((job) => job.conclusion !== null && FINISHED.has(job.conclusion))
    .map((job) => {
      const setup = (job.steps ?? [])
        .filter((step) => SETUP_STEP.test(step.name))
        .reduce((sum, step) => sum + seconds(step.started_at, step.completed_at), 0);
      // A slow cache restore is the runner's, and setup has its own ceiling.
      const running = seconds(job.started_at, job.completed_at) - setup;
      const setupBudget = ceiling(budgets.setup, job.name);
      const budget = ceiling(budgets.running, job.name);
      const over = [];
      if (setup > setupBudget) over.push(`setup ${setup} s > ${setupBudget} s`);
      if (running > budget) over.push(`running ${running} s > ${budget} s`);
      return {
        name: job.name,
        waiting: seconds(job.created_at, job.started_at),
        setup,
        running,
        budget,
        over,
      };
    });
}

/** @typedef {{ id: number, run_attempt: number, created_at: string, head_sha: string }} RunSummary */

/**
 * The last finished run of the same workflow on the repository's default
 * branch before this one, as a run URL, its last attempt and its commit; null
 * when none.
 * @param {string} api @param {string} repository @param {string} run @param {string} token @param {typeof fetch} request
 * @returns {Promise<{ url: string, attempt: number, sha: string } | null>}
 */
export async function previousRun(api, repository, run, token, request = fetch) {
  const repo = `${api}/repos/${repository}`;
  /** @param {string} url */
  const read = async (url) => /** @type {any} */ (await (await get(url, token, request)).json());
  /** @type {RunSummary & { workflow_id: number }} */
  const current = await read(`${repo}/actions/runs/${run}`);
  /** @type {{ default_branch: string }} */
  const { default_branch: branch } = await read(repo);
  const query = new URLSearchParams({
    branch,
    status: "completed",
    created: `<${current.created_at}`,
    per_page: "100",
  });
  /** @type {RunSummary | undefined} */
  let before;
  let page = 1;
  for (;;) {
    query.set("page", String(page));
    const response = await get(
      `${repo}/actions/workflows/${current.workflow_id}/runs?${query}`,
      token,
      request,
    );
    const { total_count, workflow_runs } =
      /** @type {{ total_count: number, workflow_runs: RunSummary[] }} */ (await response.json());
    const priorBest = before;
    for (const r of workflow_runs) {
      if (
        r.id !== current.id &&
        r.created_at < current.created_at &&
        (!before || r.created_at > before.created_at)
      )
        before = r;
    }
    if (total_count >= 1000) {
      // Filtered Actions searches expose only 1,000 results. Search just the
      // seconds still capable of beating this candidate instead of trusting a truncated list.
      if (!before || before === priorBest) throw new Error("Cannot narrow workflow run history");
      const from = Date.parse(before.created_at) + 1000;
      const to = Date.parse(current.created_at) - 1000;
      if (from > to) break;
      const second = (/** @type {number} */ ms) => new Date(ms).toISOString().replace(".000Z", "Z");
      query.set("created", `${second(from)}..${second(to)}`);
      page = 1;
    } else {
      if (!response.headers.get("link")?.includes('rel="next"')) break;
      page++;
    }
  }
  return before
    ? {
        url: `${repo}/actions/runs/${before.id}`,
        attempt: before.run_attempt,
        sha: before.head_sha,
      }
    : null;
}

/**
 * The budgets file as it stood at a commit, so a run is judged by its own
 * ceilings; null where the commit had none.
 * @param {string} api @param {string} repository @param {string} path @param {string} sha @param {string} token @param {typeof fetch} request
 * @returns {Promise<Budgets | null>}
 */
export async function budgetsAt(api, repository, path, sha, token, request = fetch) {
  const url = `${api}/repos/${repository}/contents/${path}?ref=${sha}`;
  const response = await request(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github.raw+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return /** @type {Budgets} */ (await response.json());
}

const kind = (/** @type {string} */ over) => over.split(" ")[0];

/**
 * Marks the overruns the previous run had too, in setup or in running: each
 * ceiling sits near the p99, so one slow runner goes over on its own, while a
 * slowdown the repository made goes over again.
 * @param {readonly Row[]} rows @param {readonly Row[]} previous
 * @returns {Row[]}
 */
export function markRepeated(rows, previous) {
  const before = new Map(previous.map((r) => [r.name, r.over.map(kind)]));
  return rows.map((r) => ({
    ...r,
    repeated: r.over.filter((o) => before.get(r.name)?.includes(kind(o))),
  }));
}

/** @param {Row} r */
function verdict(r) {
  if (r.over.length === 0) return "ok";
  const once = r.over.filter((o) => !r.repeated?.includes(o));
  return [
    r.repeated?.length ? `over, as in the last run: ${r.repeated.join(", ")}` : "",
    once.length ? `over once: ${once.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/** @param {readonly Row[]} rows */
export function renderBudgets(rows) {
  const lines = [
    "| Job | Waiting | Setup | Running | Budget | |",
    "|---|---:|---:|---:|---:|---|",
    ...rows.map(
      (r) =>
        `| ${r.name} | ${r.waiting} s | ${r.setup} s | ${r.running} s | ${r.budget} s | ${verdict(r)} |`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}
