import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ContextChoice, contextArgs, describeContext } from "./commands/options.js";
import { renderContext, summarizeContext } from "./context.js";
import type { Instance } from "./instance.js";
import { type PlanCasesOptions, planCases } from "./plan-cases.js";

export interface ContextOptions extends Omit<PlanCasesOptions, "planArgs"> {
  outDir: string;
  choice: ContextChoice;
}

// No model is called: `ocra review --plan` counts each task's first prompt
// by source.
export async function measureContext(
  instances: readonly Instance[],
  options: ContextOptions,
): Promise<string> {
  const planned = await planCases(instances, {
    ...options,
    planArgs: contextArgs(options.choice),
  });
  const cases = planned.map(({ id, plan }) => ({ id, tasks: plan.tasks }));
  const summary = summarizeContext(cases);
  const markdown = renderContext(summary, describeContext(options.choice));
  await mkdir(options.outDir, { recursive: true });
  await writeFile(
    join(options.outDir, "context.json"),
    `${JSON.stringify({ summary, cases }, null, 2)}\n`,
  );
  await writeFile(join(options.outDir, "context.md"), markdown);
  return markdown;
}
