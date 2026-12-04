# Code Review Bench, offline set

The 50 pull requests and 173 golden comments of Martian's offline [Code Review Bench](https://github.com/withmartian/code-review-benchmark) (`offline/golden_comments/*.json` at the revision `cases.json` names), under its MIT licence (`LICENSE`). `ocra-eval run --dataset crb` reviews them; the user manual's evaluation page says how they are scored.

The bench names each pull request by URL only. `cases.json` adds what a local review needs, read from git and never from a model:

- `baseCommit` and `headCommit`: the head is `refs/pull/<n>/head`. The base is the merge base of the head and the branch the pull request targets: the default branch for an upstream pull request, the first parent of `refs/pull/<n>/merge` for one in an evaluation fork.
- Two fork pull requests have no merge ref, so their base is read from the head's own history and the golden comments: `sentry-greptile-1` is the head's one commit (the audit log paginator), `sentry-greptile-3` its last two (the upsampled error count and its cache).
- `changeLines`: insertions plus deletions of `git diff --shortstat <base> <head>`.
- `language`: the project's main language, as the bench's README lists it.

To take a newer revision of the bench, regenerate the file the same way and change `source.revision`; `ocra-eval list --dataset crb` validates it.
