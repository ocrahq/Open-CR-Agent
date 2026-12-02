# ADR-0088: A finding stays critical only when the verifier finds a critical consequence

- Status: accepted
- Date: 2026-12-02

## Context

A critical finding is the one severity that blocks: it makes the verdict `significant_concerns` once the verifier confirms it, and ocra Cloud does not call a pull request ready to merge while one is open. So it must be right about the severity, not only about the problem.

The 281 critical findings of the 20 golden `eval compare` runs from 2026-11-23 to 2026-11-29 (1,060 reviews, Sonnet and Haiku) were rescored per finding. None was wrong about the problem: 270 matched a golden claim and the other 11 were unlabelled. But none of the claims they matched asks for critical, and by the reviewers' own definition few were: a compile break (FreeCAD, ragflow: 158), a missing `break` that hides documentation tiles (keycloak: 39), a helper added to the plugin list whose own body calls it "dead weight at best" (69), a documentation promise no code keeps (9). 224 of the 281 were confirmed by the verifier, whose prompt said severity was not its concern, and the judge may not downgrade a confirmed critical (that protection stops a change's text from arguing a blocker away). Once a reviewer said critical, nothing checked it.

## Decision

- The verifier, which reads the diff, the file and the related code, also answers for each critical finding it does not refute whether its consequence is critical: a crash, hang or outage on a path real use takes; data loss or corruption; an exploitable vulnerability; an exposed secret. Wrong behaviour on a narrow path, anything the build, compiler, type checker or tests report before merging, a documentation mismatch, dead code, or a consequence the finding calls harmless is not.
- A critical finding it answers `false` for becomes a warning, kept, with its verification unchanged. The demotion is recorded in `verification_finished` (`recalibrated`) and the run's trace.
- No answer, an invalid one or a failed call keeps the finding critical: the run is not made cleaner by a check that did not happen. Nor does doubt: the verifier lowers a finding only when the code shown, or the finding itself, establishes that the consequence is smaller, never because the code that would show it is out of sight.
- The judge may lower severities as before but never raise a finding to critical; it reads only the quoted code, so a critical it made would not have passed the verifier's check.

## Consequences

- A critical finding in a report now means a confirmed problem with a critical consequence, or one the verifier could not settle (unconfirmed, which still never blocks).
- The verifier's demotion reads the change's text like everything else, so a change could argue its own blocker down to a warning. It could already argue the verifier into refuting the finding, which is stronger; a demoted finding is still shown.
- Golden recall cannot fall from this: no claim requires critical.
- Measured with `eval compare` run 46830693659 (Sonnet, 10 smoke cases and 5 cases whose required claim has a critical consequence, 3 repeats a side): critical findings 11 to 4, none of the remaining ones on a compile break; the verifier lowered 7 (FreeCAD and ragflow build breaks, one stray plugin entry, and once the typescript-go nil dereference, "the callee is not shown"); precision, recall and golden recall within noise, the 13 required claims found equally often, cost per PR +3.7%. That one real critical lowered for want of the callee is why doubt keeps a finding critical. With that rule, run 46849319192 (the four cases concerned, 3 repeats a side, both on 0.29.1): criticals 9 to 6, the six lowered all build or type errors, the typescript-go nil dereference critical 3 of 3 on both sides, quality within noise. The stray plugin entry of `ocra-coverage-gaps` still comes out critical: the verifier reads its consequence as a failure in code it cannot see.
