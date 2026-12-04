# ADR-0091: Formal checks are evidence beside a finding

- Status: accepted
- Date: 2026-12-04

## Context

Some findings make a claim a machine can test. "Two deposits that interleave lose one" is a claim about an order of events; "the loop reads one element past the end" and "a suspended owner can still edit" are claims about one input. A reader of such a finding has to replay the schedule or the input in their head, and so does the verifier, which reads code and answers in words.

A solver answers these exactly, on a model of the code. The model is the weak point: a language model writes it from the code shown, and a wrong model proves a wrong thing with full confidence. So the question is not whether to run a solver but what its answer may be used for, and how a reader can tell a real result from an artefact of the model.

## Decision

- **A stage after the fix stage, off by default** (`formalChecks`, `--formal-checks`, `stages.formalChecks`). It runs on the findings the report keeps, so nothing it finds reaches Verify, the judge or the verdict.
- **Evidence only.** A check adds `checks[]` to its finding. It never changes a severity, a `verification`, a finding's place in the report, the verdict or the exit code. A test runs the same review with the stage on and off and compares them.
- **Code decides which findings qualify:** a warning or worse that is not low-confidence, whose title or body names an order of events (race, interleaving, lost update, double submit, check-then-act, a step before or after a lock, a transaction or a check) or a property of one input (a bound, an overflow, rounding, a pricing or permission rule). At most five a run, the most severe first.
- **Step 1, SMT.** One call on the verifier's model and settings writes a small SMT-LIB model and one Bool term, the violation. The model must declare `fix_applied` once and may use only `declare-const`, `declare-fun`, `define-fun` and `assert`; the engine adds every other command. Z3 runs from the `z3-solver` WebAssembly package, an optional dependency of the CLI pinned to one version. An order of events is stated as a bounded interleaving.
- **Step 2, TLC, only where `java` and the TLA+ tools are present.** One TLA+ module named `OcraCheck` with a constant `FixApplied` and the definitions `Init`, `Next` and `Safe`, over `Naturals`, `Integers`, `Sequences` and `FiniteSets` only, with no `INSTANCE`; the engine writes the configuration. Core owns these rules and the stage already takes a TLC answer; the CLI's solver adapter offers TLC in a later change. No proof assistant.
- **The same model, with the fix applied, must give the opposite answer.** The engine asks about the code as changed (`fix_applied` false) and as fixed (true). A result is shown only when one has a counterexample and the other has none. It also asks each side without the violation, and shows nothing when the side without a counterexample has no behaviour at all: a model that rules everything out would otherwise read as proof. TLC reports the states it reached for the same purpose.
- **Outcomes** describe the code as changed: `counterexample_found` (with the input or the trace), `no_counterexample`, `holds_under_assumptions` (no counterexample, and the model states assumptions), `not_run` with a reason (`call_failed`, `inexpressible`, `invalid_model`, `solver_failed`, `timeout`, `vacuous`, `same_outcome`). A check that did not run stays on the finding and in the trace; no surface shows it as a result.
- **The specification is untrusted input.** It is checked against the rules above before any solver sees it. The solver runs in a child process started with an argument array, no shell and an empty environment. For Z3 that is a Node process under the permission model: it may read installed packages and its own script, and may not write a file, start a process or load native code. Z3 stops at 10 seconds and 512 MB; the process is killed at twice each. A script Z3 cannot read is a failure, not an empty problem that is satisfiable.
- **Spend** is charged outside the review share, so it comes from what the run keeps for Verify and Judge, and no call is made once the limit is used up.
- **Carried everywhere a finding goes:** the JSON report (`findings[].checks`, `formalChecks`), SARIF (`properties.checks`), the terminal, a folded section in the pull or merge request comment, the trace, and the ocra Cloud upload (`sharedCheckSchema`: at most two a finding, redacted and cut like the finding's other text).

## Consequences

- A shown result means: on a model a language model wrote, the solver found (or did not find) a violation, and the same model with the fix behaves the other way. It does not mean the model matches the code. The section says so where it is shown, and prints the specification so a reader can check it.
- The two-run rule drops honest results too: a real defect whose proposed fix the model cannot express shows nothing. That is the intended trade: fewer results, each harder to get by accident.
- A model can still write a specification in which `fix_applied` does nothing but remove the violation. The control runs catch a model with no behaviour, not one that is wrong about the code. This is why a check never touches the verdict, and why it stays off by default until a paid evaluation measures how often shown results are right.
- `z3-solver` adds about 39 MB to an installation that keeps optional dependencies; without it the stage warns and runs nothing. Node 22's permission model does not cover the network: what keeps the solver off it is that its process is given no environment or credentials, that the specification can only declare, define and assert, and that Z3 opens no connection.
- The qualifying rule is a list of words. It will miss findings that state such a claim in other words, and take some that only mention one; the model's `expressible: false` answers for the second.
- The solver adapter lives in the CLI, which covers the command, the Action and the runner of a hosted or self-hosted ocra Cloud. It becomes a package of its own when a second caller needs it.
