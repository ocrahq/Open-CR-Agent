import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import type { Instance } from "../instance.js";
import { createJudge } from "../judges.js";
import { type Repetition, readRepeats } from "../repeat.js";
import { type RunInfo, runInfoSchema } from "../report.js";
import { type InstanceResult, readResult } from "../results.js";
import { checkRunFile, RUN_FILES_VERSION } from "../run-files.js";
import { dataset, loadInstances, type Output, parse } from "./options.js";
import { writeRepeats, writeSummary } from "./summary.js";

export async function rescore(
  argv: string[],
  out: Output,
  _err: Output,
  env: NodeJS.ProcessEnv,
): Promise<number> {
  const { values, positionals } = parse(argv);
  const runDir = positionals[0];
  if (!runDir) throw new Error("score needs a run directory");
  const judge = createJudge(values["mock-judge"] === true, env);
  const repeats = await readRepeats(runDir);
  const score = (input: ScoreInput) =>
    writeSummary(
      input.dir,
      { ...input.info, judge: judge.description },
      input.instances,
      input.results,
      judge,
      runDir,
    );
  if (!repeats) {
    const { markdown } = await score(await readScoreInput(runDir, values["golden-dir"]));
    out.write(`${markdown}\nWritten to ${runDir}\n`);
    return 0;
  }
  // Check every saved selection and result before judging or replacing
  // summaries. A stale case in r2 must not leave r1 scored on its own.
  const pending = [];
  for (const name of repeats.runs) {
    pending.push({ name, input: await readScoreInput(join(runDir, name), values["golden-dir"]) });
  }
  const runs: Repetition[] = [];
  for (const { name, input } of pending) {
    runs.push({ name, saved: (await score(input)).saved });
  }
  return writeRepeats(runDir, basename(resolve(runDir)), runs, out);
}

// run.json: what a run was asked for, and the PRs it took, in order.
const savedRunSchema = z.strictObject({
  version: z.literal(RUN_FILES_VERSION).exactOptional(),
  info: runInfoSchema,
  ids: z.array(z.string()),
});

interface ScoreInput {
  dir: string;
  info: RunInfo;
  instances: Instance[];
  results: InstanceResult[];
}

async function readScoreInput(
  runDir: string,
  goldenDirFlag: string | undefined,
): Promise<ScoreInput> {
  const path = join(runDir, "run.json");
  const data: unknown = JSON.parse(await readFile(path, "utf8"));
  checkRunFile(path, data);
  const saved = savedRunSchema.parse(data);
  // run.json is a file on disk like any other: its ids become paths below.
  const bad = saved.ids.find((id) => !/^[\w.@-]+$/.test(id) || id.startsWith("."));
  if (bad !== undefined) throw new Error(`run.json lists an invalid id "${bad}"`);
  if (new Set(saved.ids).size !== saved.ids.length) {
    throw new Error(
      `${path} lists a duplicate id. Select distinct ids with ocra-eval list and run under a new label.`,
    );
  }
  const savedDir = saved.info.selection.goldenDir;
  const goldenDir = goldenDirFlag
    ? resolve(goldenDirFlag)
    : typeof savedDir === "string"
      ? savedDir
      : undefined;
  const name = saved.info.selection.dataset;
  const all = await loadInstances(
    dataset({ dataset: typeof name === "string" ? name : undefined }),
    {
      "golden-dir": goldenDir,
    },
  );
  const byId = new Map(all.map((instance) => [instance.id, instance]));
  const instances = saved.ids.map((id) => {
    const instance = byId.get(id);
    if (!instance) {
      throw new Error(
        `${path} lists "${id}", which is not in the dataset. Restore the original cases or select current ids with ocra-eval list and run under a new label.`,
      );
    }
    return instance;
  });
  const results: InstanceResult[] = [];
  for (const id of saved.ids) {
    // A PR the run never reached has no result.
    const resultPath = join(runDir, "instances", `${id}.json`);
    const result = await readResult(resultPath);
    if (!result) continue;
    if (result.id !== id) {
      throw new Error(`${resultPath} holds the result for "${result.id}", expected "${id}"`);
    }
    results.push(result);
  }
  return {
    dir: runDir,
    info: {
      ...saved.info,
      // adjudicate writes labels where the cases were read from.
      selection: { ...saved.info.selection, ...(goldenDir ? { goldenDir } : {}) },
    },
    instances,
    results,
  };
}
