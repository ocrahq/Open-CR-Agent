# ADR-0085: ocra ship takes a branch to ready to merge from the author's clone, and its watch schedules the fix loop's rounds

- Status: accepted
- Date: 2026-11-30

## Context

ocra Cloud's Ship mode (beta) takes a pull request to ready to merge: it fixes the findings a repository's level allows, then failed checks and conflicts, and stops there. An author who works in a terminal wants the same from their branch without opening the console.

[ADR-0078](0078-fix-loop.md) made `ocra mend` one round with no process waiting for CI, and left starting the next round and keeping the state to a scheduler. Cloud is one. A local command can be another only if it can wait: the author runs it, and it can stay until the change request settles.

The local range has no branch ocra can commit to (`--level commit` answers `not_writable` there), and the author's clone is theirs: it may hold work ocra must not take into a commit.

## Decision

`ocra ship` runs on the current branch in four steps, then watches.

1. **Review and fix.** It refuses a detached HEAD, the trunk and a worktree with changes. It reviews the branch's commits since the trunk, then runs one `mend` round at `propose` over the critical findings and warnings the change brought in that are not marked low confidence, and writes the passed edits into the clone. Every file is checked (inside the repository, a regular file, not through a link) and patched before any is written.
2. **Commit.** One commit of exactly the files ocra fixed, with the author's identity and hooks; its message lists the findings, each title on one line, cleaned of control and format characters.
3. **Push.** An ordinary push of the branch, setting its upstream; never forced.
4. **Open.** A draft pull or merge request, unless one is open for the branch.

In a terminal the commit and the push each wait 3 seconds, with Esc to cancel. Elsewhere `--yes` is required, so a script says that it means it.

The watch is ADR-0078's scheduler. Every minute it reads the change request. When the head is new, or the last round answered `waiting`, it runs one round of `mend --checks --conflicts --level commit` with the kept state. It ends on merge or close, after 7 days, on `ocra ship stop` or Ctrl-C, at the loop's caps (`stopped`), on `not_writable`, or after 5 failures in a row. One process holds a change request's watch: a file under ocra's configuration directory names the clone, the change request, the process and the state, and a stop file beside it is `ocra ship stop`'s word to that process. The state outlives the process, so the 6 rounds and the spend limit count across watches.

ocra never approves or merges, at any step.

## Consequences

- The author sees Ship's flow without the console: one command, then lines for what happened.
- Local ship uses a fixed policy (critical and warning, then checks and conflicts). It does not read Cloud's per-repository Ship levels yet, and the watch does not take new review comments or findings: those stay the author's.
- The fixes are checked as `mend` checks them, and nothing from the repository runs; the change request's own checks test them.
- A watch is a process on the author's machine. Closing the terminal ends it, and starting `ocra ship <n>` again resumes the count.
- A clean worktree is required, so ocra's commit never takes the author's unfinished work.

## Alternatives considered

- **Committing on the local range in `mend` itself.** Keeps one command, but makes `mend` write the author's clone, which ADR-0078 kept out; ship applies the edits and commits as the author's own tool would.
- **Stashing the author's changes and restoring them.** Saves a step for the author, but a failed restore loses work. Refusing a dirty worktree costs one `git stash`.
- **A watch in CI.** Already possible with ADR-0078's scheduler in a workflow; ship is for the author who wants it now, from their terminal.
