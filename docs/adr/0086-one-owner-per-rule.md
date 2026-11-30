# ADR-0086: One owner per small rule, held by a table

- Status: accepted
- Date: 2026-11-30

## Context

The engine's larger boundaries are guarded: the layer test holds core's direction, the workspace test the packages', the API reports the public surface. An audit of all packages at `1fcf434` found no import cycle and nothing against those maps.

What it found sat below them: the same small rule written several times, each copy a few lines, with drift between the copies. The order of the severities was a rank table in seven files, two of them reversed. Report order used `localeCompare` in fourteen places, so it depended on the machine's locale. Twelve helpers cut a text to a length; half were one character over their limit and all could split a surrogate pair. The try around `JSON.parse` was written sixteen times.

No existing check sees this. A copy is legal TypeScript in the right layer; a review catches it only when the reviewer remembers the first copy.

## Decision

1. **A rule that more than one module needs has one declaration**, in the lowest module that can hold it: `core/domain.ts` for the severities, `core/text.ts` for order and cutting, `core/json.ts` for reading JSON, a package's own `git.ts` for how it starts git. The copies are migrated and deleted in the change that adds the owner; an owner without its callers is not added.
2. **`scripts/single-source.test.mjs` holds the list.** A row names the concept, a pattern that would declare it again, the files that own it and, where the rule holds for part of the tree only, that directory. The test reads every source file once and fails with the file, the line and the owner to use. A new rule is a row.
3. **A row is added with the migration, not before.** The pattern is written against the copies just removed, so it is known to match what it forbids, and is checked against the whole tree for false matches before it lands.
4. **What differs in meaning stays apart.** Two writers of a temporary file with different durability, retries with different lifetimes, a cut that appends how much was dropped: these are not copies and get no row. Deliberate duplication across a boundary neither side may cross (core and cloud-contract) lists both files as owners and keeps its own test.

## Consequences

- A second rank table, a bare `localeCompare`, a hand-written JSON try, a `process.env` read in vcs-local outside `git.ts` or a bare `exec("git")` in eval fails `npm run verify` with the name of the helper to use.
- The patterns are textual, so a copy written in a new shape passes. The table narrows the common path; it does not prove absence.
- A pattern can match honest code. The fix is the owner list or a narrower pattern in the same pull request, with the reason in the row's comment.
- Findings of one severity are ordered by path in code unit order on every machine, and a cut text holds its limit, ellipsis included. Both are in the changelog.

## Alternatives considered

- **A lint rule per concept (Biome's restricted syntax or imports).** Fits `localeCompare`, not a literal table or a three-line try; two mechanisms for one question.
- **A duplicate-code detector.** Finds long clones; these copies are three to six lines and differ in names, and its findings need a person to judge each run.
- **Review alone.** It is what let seven rank tables in.
