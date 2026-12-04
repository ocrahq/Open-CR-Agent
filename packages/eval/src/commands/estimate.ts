import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { estimateRun, parsePrice, REVIEW_COST_MULTIPLIER, renderEstimate } from "../estimate.js";
import { planCases } from "../plan-cases.js";
import { defaultOcraCommand } from "../reviewer.js";
import { selectInstances } from "../select.js";
import {
  CACHE_DIR,
  contextArgs,
  contextChoice,
  dataset,
  loadInstances,
  number,
  type Output,
  parse,
  selection,
} from "./options.js";

export async function estimate(argv: string[], out: Output, err: Output): Promise<number> {
  const { values } = parse(argv);
  const name = dataset(values);
  const instances = selectInstances(await loadInstances(name, values), selection(values));
  const repeat = number(values.repeat, "--repeat") ?? 1;
  if (!Number.isInteger(repeat) || repeat < 1)
    throw new Error("--repeat must be a whole number from 1");
  const prices = (values.price ?? []).map(parsePrice);
  const planned = await planCases(instances, {
    reposDir: values["repos-dir"] ?? join(CACHE_DIR, "repos"),
    command: defaultOcraCommand(),
    planArgs: [
      ...(values.reviewers ? ["--reviewers", values.reviewers] : []),
      ...(values.ultra ? ["--ultra"] : []),
      ...contextArgs(contextChoice(values)),
    ],
    log: (message) => err.write(`[ocra-eval] ${message}\n`),
  });
  const result = estimateRun(
    instances.map((i) => i.id),
    planned.map(({ id, plan }) => ({
      id,
      tasks: plan.tasks.length,
      promptTokens: plan.promptTokens,
    })),
    {
      repeat,
      multiplier: number(values.multiplier, "--multiplier") ?? REVIEW_COST_MULTIPLIER,
      prices,
    },
  );
  const label = values.label ?? "estimate";
  const outDir = resolve(values.out ?? ".ocra/eval", label);
  const scope = `${name}${values.tier ? ` (tier ${values.tier})` : ""}`;
  const markdown = renderEstimate(label, scope, result);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, "estimate.json"), `${JSON.stringify(result, null, 2)}\n`);
  await writeFile(join(outDir, "estimate.md"), markdown);
  out.write(`${markdown}\nWritten to ${outDir}\n`);
  return 0;
}
