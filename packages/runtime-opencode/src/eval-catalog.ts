import { writeFile } from "node:fs/promises";
import type { OpencodeClient } from "@opencode-ai/sdk/v2";
import { offlinePriceTier } from "./offline-models.js";

export async function writeEvalCatalog(
  file: string,
  config: OpencodeClient["config"],
  models: readonly string[],
  offlinePricing: boolean,
): Promise<void> {
  const selected = new Set(models);
  const loaded = await config.providers({}, { signal: AbortSignal.timeout(5_000) });
  const catalog = Object.fromEntries(
    (loaded.data?.providers ?? []).map((provider) => [
      provider.id,
      {
        models: Object.fromEntries(
          Object.entries(provider.models)
            .filter(([id]) => selected.has(`${provider.id}/${id}`))
            .map(([id, model]) => {
              const price = offlinePricing ? offlinePriceTier(provider.id, id) : undefined;
              const rates = (cost: typeof model.cost) => ({
                input: cost.input,
                output: cost.output,
                cache_read: cost.cache.read,
                cache_write: cost.cache.write,
              });
              const tiers = price
                ? [price.tier]
                : model.cost.tiers?.map((tier) => ({ ...rates(tier), tier: tier.tier }));
              return [
                id,
                {
                  cost: {
                    ...rates(model.cost),
                    ...(tiers ? { tiers } : {}),
                    ...(model.cost.experimentalOver200K
                      ? { context_over_200k: rates(model.cost.experimentalOver200K) }
                      : {}),
                  },
                  limit: model.limit,
                  temperature: model.capabilities.temperature,
                  reasoning: model.capabilities.reasoning,
                  tool_call: model.capabilities.toolcall,
                },
              ];
            }),
        ),
      },
    ]),
  );
  await writeFile(file, JSON.stringify(catalog), { mode: 0o600, flag: "wx" });
}
