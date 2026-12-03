import { setTimeout as sleep } from "node:timers/promises";
import { OcraError } from "@open-cr-agent/core";
import { type Countdown, terminalCountdown } from "../io/countdown.js";
import { EXIT } from "../io/exit.js";
import type { Output } from "../io/output.js";
import { parseArgs } from "../io/parse-args.js";
import { forTerminal } from "../io/terminal.js";
import { UsageError } from "../io/usage-error.js";
import { maxCost } from "./fix-input.js";
import { runMendRound } from "./mend-round.js";
import { namedPlace } from "./platform-place.js";
import type { ReviewArgs } from "./review/args.js";
import type { ReviewDeps } from "./review/deps.js";
import { type ReviewIo, resolveRun } from "./review/resolve-run.js";
import { reviewAndFix } from "./ship/prepare.js";
import { commitFixes, fixMessage, pushBranch, pushed } from "./ship/publish.js";
import { WATCH_DAYS, type WatchEnd, watchChange } from "./ship/watch.js";
import { askStop, holdWatch } from "./ship/watches.js";
import { StackGit } from "./stack/git.js";
import { type PlacedHost, stackHost } from "./stack/host.js";

export const SHIP_USAGE = `Usage: ocra ship [<n>] [options]
       ocra ship stop [<n>]

Takes the current branch to ready to merge (beta). ocra reviews the
branch's commits since the trunk, fixes the critical findings and warnings
it can (never suggestions), commits the fixes, pushes the branch, opens a
draft pull or merge request, then watches it: when its checks fail or it
conflicts with the base branch, one round of ocra mend fixes that and
pushes one commit. ocra never approves, merges or force-pushes.

Commands:
  ocra ship        Review, fix, commit, push, open a draft, then watch it
  ocra ship <n>    Watch pull or merge request <n>, already open
  ocra ship stop   Stop the watch of this branch's change request (or <n>'s);
                   a round under way finishes its commit first

The commit and the push each wait 3 seconds in a terminal: Esc cancels,
doing nothing goes ahead. Elsewhere, pass --yes. The watch ends when the
change request merges or closes, after ${WATCH_DAYS} days, on ocra ship stop or
Ctrl-C, or when the rounds run out (6, as for ocra mend).

Options:
  --yes                Commit and push without the 3 seconds to cancel
  --repo <owner/name>  The GitHub repository (default: GITHUB_REPOSITORY or origin)
  --project <id|path>  The GitLab project (default: CI_PROJECT_ID or origin)
  --max-cost-usd <n>   Spend limit for the review, and for the rounds together
  -h, --help           Show help

Needs GITHUB_TOKEN (or GH_TOKEN) or GITLAB_TOKEN.
`;

const WAIT_SECONDS = 3;
const STOP_POLL_MS = 2_000;

export async function shipCommand(argv: string[], io: ReviewIo, deps: ReviewDeps): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      yes: { type: "boolean" },
      repo: { type: "string" },
      project: { type: "string" },
      "max-cost-usd": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    io.out.write(SHIP_USAGE);
    return EXIT.ok;
  }
  const [first, second, ...extra] = positionals;
  if (extra.length > 0 || (first !== "stop" && second !== undefined)) {
    throw new UsageError("Too many arguments for ocra ship");
  }
  const git = new StackGit(deps.cwd);
  const root = await git.run(["rev-parse", "--show-toplevel"]);
  const say = (line: string) => io.out.write(`${line}\n`);
  if (first === "stop") {
    const number = second === undefined ? undefined : numberOf(second);
    const branch = await git.run(["branch", "--show-current"]);
    const stopped = await askStop(deps.env, root, { ...(number ? { number } : {}), branch });
    if (stopped === "none") say("No ocra ship is watching here.");
    else if (stopped === "several")
      throw new UsageError("Several watches run here: name one, ocra ship stop <n>");
    else say(`Asked the watch of ${stopped.label} to stop.`);
    return EXIT.ok;
  }
  const maxCostUsd = maxCost(values["max-cost-usd"]);
  const placed = await stackHost(root, namedPlace(values), deps, (m) =>
    io.err.write(`warning: ${m}\n`),
  );
  const quiet: ReviewIo = { out: { write: () => {} }, err: io.err };
  const opened =
    first === undefined
      ? await shipBranch(
          git,
          root,
          placed,
          { yes: values.yes === true, maxCostUsd },
          say,
          quiet,
          deps,
        )
      : { number: numberOf(first) };
  if (opened === "done") return EXIT.ok;
  if (opened === "interrupted") return EXIT.interrupted;
  if (opened === "error") return EXIT.error;
  if (opened === "incomplete") return EXIT.incomplete;
  const repository = namedPlace(values)?.repository;
  const end = await watch(
    root,
    placed,
    { number: opened.number, repository },
    maxCostUsd,
    say,
    quiet,
    deps,
  );
  return end === "interrupted" ? EXIT.interrupted : EXIT.ok;
}

function numberOf(text: string): number {
  const n = Number(text.replace(/^[#!]/, ""));
  if (!Number.isInteger(n) || n <= 0)
    throw new UsageError(`Not a pull or merge request number: ${text}`);
  return n;
}

async function shipBranch(
  git: StackGit,
  root: string,
  { host, sigil }: PlacedHost,
  options: { yes: boolean; maxCostUsd: number | undefined },
  say: (line: string) => void,
  io: ReviewIo,
  deps: ReviewDeps,
): Promise<{ number: number } | "done" | "interrupted" | "error" | "incomplete"> {
  const go = countdownOf(options.yes, deps, io.err);
  const branch = await git.run(["branch", "--show-current"]);
  if (!branch) throw new OcraError("INPUT_USAGE", "ocra ship works on a branch; HEAD is detached");
  const trunk = await git.trunk();
  if (branch === trunk) {
    throw new OcraError("INPUT_USAGE", `ocra ship works on a branch of its own, not on ${trunk}`);
  }
  await git.assertClean();
  const head = await git.run(["rev-parse", "HEAD"]);
  const from = await git.run(["merge-base", await git.trunkRef(trunk), "HEAD"]);
  if (from === head) {
    say(`Nothing to ship: ${forTerminal(branch)} has no commits on top of ${trunk}.`);
    return "done";
  }
  say(`ocra ship · Beta · ${forTerminal(branch)} onto ${trunk}`);
  const interrupt = new AbortController();
  const stopListening = deps.onInterrupt?.(() => interrupt.abort());
  let prepared: Awaited<ReturnType<typeof reviewAndFix>>;
  try {
    prepared = await reviewAndFix(
      root,
      from,
      head,
      {
        signal: interrupt.signal,
        ...(options.maxCostUsd !== undefined ? { maxCostUsd: options.maxCostUsd } : {}),
      },
      io,
      deps,
    );
  } finally {
    stopListening?.();
  }
  if (prepared === "interrupted") return "interrupted";
  if (prepared === "error" || prepared === "incomplete") {
    say("Ship needs a complete review; nothing was fixed, committed, pushed, or opened.");
    return prepared;
  }
  const { counts } = prepared;
  say(
    `✓ Reviewed your changes  ${counts.critical} critical · ${counts.warning} warning${counts.warning === 1 ? "" : "s"} · ${counts.suggestion} suggestion${counts.suggestion === 1 ? "" : "s"}, left for you`,
  );
  if (prepared.left > 0) say(`! ${prepared.left} more ocra could not fix, left for you`);
  let committed = false;
  if (prepared.fixed.length > 0) {
    const message = fixMessage(prepared.fixed);
    say(`✓ Fixed ${prepared.fixed.length}  ${forTerminal(prepared.paths.join(", "))}`);
    say(
      `› Commit ${prepared.paths.length} file${prepared.paths.length === 1 ? "" : "s"}  ${message.split("\n")[0]}`,
    );
    if (!(await go("committing", WAIT_SECONDS))) {
      say("Cancelled: the fixes are in your files, not committed.");
      return "done";
    }
    const sha = await commitFixes(git, prepared.paths, message);
    committed = true;
    say(`✓ Committed ${sha.slice(0, 7)}`);
  }
  const found = await host.find(branch);
  const open = found?.state === "open" ? found : undefined;
  if (!(await pushed(git, branch)) || !open) {
    say(`› Push to origin/${forTerminal(branch)}${open ? "" : " and open a draft"}`);
    if (!(await go("pushing", WAIT_SECONDS))) {
      say(
        `Cancelled: nothing was pushed.${committed ? " To undo the commit: git reset HEAD~1" : ""}`,
      );
      return "done";
    }
    await pushBranch(git, branch);
  }
  if (open) {
    say(`✓ Pushed to ${sigil}${open.number}  ${forTerminal(open.webUrl)}`);
    return { number: open.number };
  }
  const subject = await git.run(["log", "--reverse", "--format=%s", `${from}..HEAD`]);
  const request = await host.open({
    head: branch,
    base: trunk,
    title: subject.split("\n")[0] || branch,
    body: "",
    draft: true,
  });
  say(`✓ Opened ${sigil}${request.number} (draft)  ${forTerminal(request.webUrl)}`);
  return { number: request.number };
}

function countdownOf(yes: boolean, deps: ReviewDeps, out: Output): Countdown {
  if (yes) return async () => true;
  if (!deps.keys) {
    throw new UsageError(
      "ocra ship waits for Esc before it commits and pushes, which needs a terminal; pass --yes",
    );
  }
  return terminalCountdown(deps.keys, out);
}

async function watch(
  root: string,
  { host, sigil }: PlacedHost,
  { number, repository }: { number: number; repository: string | undefined },
  maxCostUsd: number | undefined,
  say: (line: string) => void,
  io: ReviewIo,
  deps: ReviewDeps,
): Promise<WatchEnd> {
  const label = `${sigil}${number}`;
  const change: Pick<ReviewArgs, "pullRequest" | "mergeRequest"> =
    sigil === "#"
      ? { pullRequest: { number, publish: false, ...(repository ? { repo: repository } : {}) } }
      : {
          mergeRequest: {
            iid: number,
            publish: false,
            ...(repository ? { project: repository } : {}),
          },
        };
  const args: ReviewArgs = { target: { mode: "workspace" }, format: "text", ...change };
  const read = async () =>
    (await resolveRun(args, io, deps, { logged: false })).vcs.getChangeRequest();
  const first = await read();
  const branch = first.branch ?? "";
  const held = await holdWatch(deps.env, { root, number, label, branch, startedAt: deps.now() });
  if ("heldBy" in held) {
    say(`ocra ship is already watching ${label} (process ${held.heldBy}).`);
    return "stopped";
  }
  say(
    `◷ Watching ${label} until it merges or closes, for ${WATCH_DAYS} days at most, or until ocra ship stop. Fixes it pushes reach this clone with git pull.`,
  );
  const interrupt = new AbortController();
  const stopListening = deps.onInterrupt?.(() => interrupt.abort());
  try {
    return await watchChange(
      {
        async look() {
          const now = await read();
          const found = branch ? await host.find(branch) : undefined;
          const state = !branch ? "open" : found?.number === number ? found.state : "closed";
          return { state, head: now.headSha };
        },
        round: async (state) => {
          const ran = await runMendRound(
            args,
            {
              findings: [],
              checks: true,
              conflicts: true,
              level: "commit",
              protectedPaths: [],
              ...(state ? { state } : {}),
              ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
            },
            io,
            deps,
          );
          return ran === "interrupted" ? ran : ran.result;
        },
        stopAsked: held.stopAsked,
        keep: held.keep,
        async pause(ms) {
          for (let waited = 0; waited < ms && !interrupt.signal.aborted; waited += STOP_POLL_MS) {
            await sleep(STOP_POLL_MS, undefined, { signal: interrupt.signal }).catch(() => {});
            if (await held.stopAsked()) return;
          }
        },
        now: deps.now,
        say,
        signal: interrupt.signal,
      },
      { label, startedAt: deps.now(), ...(held.watch.state ? { state: held.watch.state } : {}) },
    );
  } finally {
    stopListening?.();
    await held.end();
  }
}
