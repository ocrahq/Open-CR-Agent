# Contributing

Thank you for helping. What helps most right now:

- **Bug reports with a reproduction**: the ocra version, the command or workflow, and the smallest change that shows the problem.
- **Review results from real use**: a finding that was wrong, or an issue ocra missed, on code you can share. These become [golden cases](docs/adr/0011-golden-eval-set.md), the measure every quality change is judged by.
- **Platform and integration requests**: which platform, hosted or self-managed, and whether you could test a first version.
- Fixes to the manual, in either language.

Security problems do not go in public issues: see [SECURITY.md](SECURITY.md).

## Before you write code

Open an issue first for anything larger than a small fix, so we can agree on the approach before you spend time on it. The [roadmap](docs/roadmap.md) says what is in scope now. Two things are frozen until there is credit to measure them: prompts, rules and reviewers, and any change marked `[needs-eval]`. Those need an evaluation run before they can merge.

## Setting up

Requires Node.js 22.19 or newer and Git.

```bash
git clone https://github.com/ocrahq/Open-CR-Agent.git
cd Open-CR-Agent && npm install && npm run build
npm run verify   # Biome, type check and tests; no model or network calls
```

`npm link --workspace @open-cr-agent/cli` puts `ocra` from your checkout on your path. A real review needs a [model key](docs/manual/en/quickstart.mdx) or a [local Codex sign-in](docs/manual/en/installation.mdx#with-codex).

## The rules

The [architecture map](docs/architecture.md) links to the engine’s contracts and dependency checks.

- Keep a pull request to one change, and keep `npm run verify` green.
- New behavior ships with a test at the lowest layer that can express it; a fix ships with a test that fails without it.
- Tests never call a model or the network: use the fakes next to the tests.
- A change to user-facing behavior updates the manual in `docs/manual/en` and `docs/manual/zh` in the same pull request. If you cannot write one of the two languages, say so in the pull request and a maintainer will add it.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (CI checks a pull request's commits; `npx commitlint --from origin/main` checks yours); pull requests are merged with a rebase, so each commit lands on `main` as written.

## License

ocra is licensed under [Apache-2.0](LICENSE). By contributing, you agree that your contribution is licensed under the same terms (section 5 of the license). There is no contributor license agreement.

## Conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Shared maintainer policy

This repository keeps the cross-project operations agreement here. The sibling projects carry the same signed-off text in their root instructions.

## Working with agents

Mirrored word for word in the AGENTS.md of ocra, ocra-cloud and ocra-site: change all three together. Each repository's AGENTS check compares this section's SHA-256 with the one it expects and keeps the file under 150 lines.

- **One owner per issue queue, one worktree per session.** Never edit a checkout another session is using.
- **Agents deploy ocra-site and ocra-cloud,** only committed `origin/main` with green CI, from a clean temporary worktree, with the repository's `npm run deploy`. Before a deploy that applies D1 migrations, record a Time Travel bookmark (`npx wrangler d1 time-travel info ocra-cloud`). Afterwards check the live result and report what went out: commit, migrations, bookmark.
- **The maintainer keeps** secret-store changes, account, billing and plan settings, and production database writes outside migrations: prepare the exact command, then hand off.
- **A critical Dependabot alert is a P0:** fix or pin it the same day.
- **Validate what you act on, after normalising it** (`new URL()`, path resolution), never only the raw input.
- **Uniqueness and currency live in the database** (`UNIQUE`, `ON CONFLICT`, compare-and-set), never in check-then-write code.
- **A fix's test fails on the old code on an assertion,** not on a module the fix adds (in ocra, `scripts/fails-without.sh` refuses that).
- **Shapes the CLI and ocra Cloud share live in `@open-cr-agent/cloud-contract`;** never retype them.
- **Show only what exists:** mocks, demos and the landing use shipped behaviour and recorded or synthetic data, never the maintainer's accounts, numbers, keys or budget.
- **Private notes are for maintainers** with access to `ocrahq/ocra-internal` (`../ocra-internal`): `git pull --rebase` before editing it, commit and push right after, rebase on a conflict. A session without write access puts its handoff in its final report instead.
- **Keep AGENTS.md under 150 lines:** a rule a check enforces names that check; stories go to `../ocra-internal/pitfalls.md`.
