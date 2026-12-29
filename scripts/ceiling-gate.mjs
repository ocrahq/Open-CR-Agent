// CI's recall-ceiling gate: compares `ocra-eval ceiling --dataset golden`
// (ceiling.json) with the committed baseline and fails when the
// deterministic stages reach fewer expected findings than they did.
//
//   node scripts/ceiling-gate.mjs <ceiling.json> [baseline.json]
//   node scripts/ceiling-gate.mjs <ceiling.json> [baseline.json] --write
//
// --write records the measurement as the new baseline; do that in the pull
// request that changes the golden cases or raises the ceiling.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  baselineOf,
  compareCeiling,
  DEFAULT_BASELINE,
  renderComparison,
} from "./lib/ceiling-gate.mjs";

// Protect the default even when named explicitly, including an alias of
// the same file or a path to the checkout from another working directory.
/** @param {string} path */
function goldenDirectory(path) {
  const target = statSync(path, { throwIfNoEntry: false });
  for (const baseline of [
    resolve(import.meta.dirname, "..", DEFAULT_BASELINE),
    resolve(DEFAULT_BASELINE),
  ]) {
    const file = statSync(baseline, { throwIfNoEntry: false });
    if (
      resolve(path) === baseline ||
      (target && file && target.dev === file.dev && target.ino === file.ino)
    ) {
      return join(dirname(baseline), "golden");
    }
  }
  return undefined;
}

// A successful --ids or --tier run can omit cases. Check against today's
// inventory, since the previous baseline may include deliberately retired
// claims. The case loader owns schema validation. This standalone script
// only needs case ids and the keys used by baselineOf.
/**
 * @param {string} dir
 * @param {ReturnType<typeof baselineOf>} current
 * @param {import("./lib/ceiling-gate.mjs").Ceiling} report
 */
function requireFullSet(dir, current, { classified, reaches }) {
  const cases = new Set();
  const keys = new Set();
  const optionalKeys = new Set();
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
    const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (data.attack) continue;
    if (`${data.id}.json` !== file) {
      throw new Error(`${file}: case id does not match its file name`);
    }
    cases.add(data.id);
    for (const claim of data.expect ?? []) {
      const key = `${data.id} ${claim.id}`;
      if (claim.optional) optionalKeys.add(key);
      else keys.add(key);
    }
  }
  const rerun =
    "Run ocra-eval ceiling --dataset golden without filters, or write the report to another file.";
  if (
    current.instances !== cases.size ||
    reaches.some((row) => !cases.has(row.instance)) ||
    (classified !== undefined &&
      (!Array.isArray(classified) ||
        classified.length !== cases.size ||
        new Set(classified).size !== cases.size ||
        classified.some((id) => !cases.has(id)))) ||
    current.references !== keys.size ||
    Object.keys(current.reaches).some((key) => !keys.has(key))
  ) {
    throw new Error(
      `The repository baseline requires all ${cases.size} golden cases and their ${keys.size} required claims. ${rerun}`,
    );
  }
  // A legacy count can hide one clean case replacing another. Only a
  // current claim can identify a case when the report has no case list.
  if (classified === undefined) {
    const identified = new Set();
    for (const { instance, claim, optional } of reaches) {
      if (typeof claim !== "string") continue;
      if (optional === true) {
        if (optionalKeys.has(`${instance} ${claim}`)) identified.add(instance);
      } else if (optional === undefined || optional === false) {
        // baselineOf and the exact key check above cover required claims.
        identified.add(instance);
      }
    }
    if (identified.size !== cases.size) {
      throw new Error(
        `This report lacks classified case IDs and its claim rows identify only ${identified.size} of ${cases.size} cases. ${rerun}`,
      );
    }
  }
}

/** @param {string[]} argv */
function main(argv) {
  const write = argv.includes("--write");
  const [ceilingPath, baselinePath = DEFAULT_BASELINE] = argv.filter((a) => a !== "--write");
  if (!ceilingPath) {
    process.stderr.write("usage: ceiling-gate.mjs <ceiling.json> [baseline.json] [--write]\n");
    return 2;
  }
  const report = JSON.parse(readFileSync(ceilingPath, "utf8"));
  const current = baselineOf(report);
  if (write) {
    const dir = goldenDirectory(baselinePath);
    if (dir) requireFullSet(dir, current, report);
    writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
    process.stdout.write(`Wrote ${baselinePath}\n`);
    return 0;
  }
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const result = compareCeiling(baseline, current);
  process.stdout.write(renderComparison(baseline, current, result));
  return result.problems.length > 0 ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`ceiling-gate: ${String(error)}\n`);
  process.exitCode = 2;
}
