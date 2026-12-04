import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

// The process Z3 runs in (./smt.ts starts it): reads one SMT-LIB script on
// stdin, answers one line of JSON. It imports nothing but Z3, given by path,
// since it may read no other file.
const [entry = "", timeoutMs = "", memoryMb = "", maxRssMb = ""] = process.argv.slice(2);

const OK = 0;
const SAT = 1;
const UNSAT = -1;
const UNKNOWN = 0;

// Z3's worker threads keep the process alive, so it ends itself.
const answer = (value: unknown) =>
  process.stdout.write(`${JSON.stringify(value)}\n`, () => process.exit(0));

// Z3's own limit counts what it allocates; this one counts the process.
setInterval(() => {
  if (process.memoryUsage.rss() > Number(maxRssMb) * 1024 * 1024) process.exit(3);
}, 100).unref();

try {
  const script = await text(process.stdin);
  const { init } = (await import(pathToFileURL(entry).href)) as typeof import("z3-solver");
  const { Z3 } = await init();
  Z3.global_param_set("memory_max_size", memoryMb);
  Z3.global_param_set("timeout", timeoutMs);
  const context = Z3.mk_context(Z3.mk_config());
  const solver = Z3.mk_solver(context);
  Z3.solver_inc_ref(context, solver);
  Z3.solver_from_string(context, solver, script);
  // A script Z3 cannot read leaves the solver empty, which is satisfiable.
  const unread = Z3.get_error_code(context) !== OK;
  const result = unread ? UNKNOWN : await Z3.solver_check(context, solver);
  if (result === SAT) {
    const witness = Z3.model_to_string(context, Z3.solver_get_model(context, solver));
    answer({ status: "found", witness });
  } else if (result === UNSAT) {
    answer({ status: "none" });
  } else {
    const why = unread ? "" : Z3.solver_get_reason_unknown(context, solver);
    answer({ status: "failed", timedOut: /timeout|canceled/.test(why) });
  }
} catch {
  answer({ status: "failed", timedOut: false });
}
