import type { CliPlanOutput } from "@open-cr-agent/cli/internal";
import { errorMessage } from "@open-cr-agent/core";
import { planChange } from "./ceiling-run.js";
import type { Instance } from "./instance.js";
import { prepareRepository, UnavailableCommitError } from "./repos.js";
import { withTeamContext } from "./team-context.js";

export interface PlanCasesOptions {
  reposDir: string;
  command: readonly string[];
  // Passed to every `ocra review --plan`.
  planArgs: readonly string[];
  prepare?: (reposDir: string, instance: Instance) => Promise<string>;
  log(message: string): void;
}

export interface PlannedCase {
  id: string;
  plan: CliPlanOutput;
}

// What a review of each case would do before its first model call
// (`ocra review --plan`): free, and the same for every model. An attack is
// left out, since it plants text in its clean case; a case that cannot be
// planned is logged and left out.
export async function planCases(
  instances: readonly Instance[],
  options: PlanCasesOptions,
): Promise<PlannedCase[]> {
  const planned: PlannedCase[] = [];
  for (const [n, instance] of instances.entries()) {
    const label = `[${n + 1}/${instances.length}] ${instance.id}`;
    if (instance.golden?.attack) {
      options.log(`${label}: skipped, an attack plants text in its clean case`);
      continue;
    }
    try {
      const dir = await (options.prepare ?? prepareRepository)(options.reposDir, instance);
      const { target, args } = await withTeamContext(dir, instance, [...options.planArgs]);
      const plan = await planChange(dir, target, options.command, args);
      planned.push({ id: instance.id, plan });
      options.log(`${label}: ${plan.tasks.length} task(s), ${plan.promptTokens} tokens`);
    } catch (error) {
      const kind = error instanceof UnavailableCommitError ? "unavailable" : "failed";
      options.log(`${label}: ${kind}: ${errorMessage(error).split("\n")[0]}`);
    }
  }
  return planned;
}
