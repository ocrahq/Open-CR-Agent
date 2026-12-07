import { parseModel } from "@open-cr-agent/core";

// Init presets not yet in OpenCode 1.18.32's snapshot, from models.opencode.ai.
const entries = {
  openai: {
    "gpt-6-sol": model("GPT-6 Sol", "gpt-sol", true, 1_050_000, 2, 10, 0.2, 2.5, 922_000),
    "gpt-6-luna": model("GPT-6 Luna", "gpt-luna", true, 1_050_000, 0.1, 0.5, 0.01, 0.125, 922_000),
  },
  anthropic: {
    "claude-opus-5-5": model("Claude Opus 5.5", "claude-opus", false, 1_000_000, 4, 20, 0.2, 5),
    "claude-sonnet-5-5": model(
      "Claude Sonnet 5.5",
      "claude-sonnet",
      false,
      1_000_000,
      2,
      10,
      0.1,
      2.5,
    ),
  },
};

const longContextRates = {
  "gpt-6-sol": { input: 4, output: 15, cache_read: 0.4, cache_write: 5 },
  "gpt-6-luna": { input: 0.2, output: 0.75, cache_read: 0.02, cache_write: 0.25 },
};

export function offlinePriceTier(provider: string | undefined, model: string | undefined) {
  if (provider !== "openai" || (model !== "gpt-6-sol" && model !== "gpt-6-luna")) return undefined;
  return {
    base: entries.openai[model].cost,
    tier: { ...longContextRates[model], tier: { type: "context" as const, size: 272_000 } },
  };
}

export function offlinePriceAdjustment(
  provider: string | undefined,
  model: string | undefined,
  tokens: {
    input?: number | undefined;
    output?: number | undefined;
    reasoning?: number | undefined;
    cache?: { read?: number | undefined; write?: number | undefined } | undefined;
  },
): number {
  const price = offlinePriceTier(provider, model);
  if (!price) return 0;
  const { base, tier } = price;
  const { input = 0, output = 0, reasoning = 0, cache: { read = 0, write = 0 } = {} } = tokens;
  if (input + read + write <= tier.tier.size) return 0;
  return (
    (input * (tier.input - base.input) +
      (output + reasoning) * (tier.output - base.output) +
      read * (tier.cache_read - base.cache_read) +
      write * (tier.cache_write - base.cache_write)) /
    1_000_000
  );
}

function model(
  name: string,
  family: string,
  temperature: boolean,
  context: number,
  input: number,
  output: number,
  cache_read: number,
  cache_write: number,
  maxInput?: number,
) {
  return {
    name,
    family,
    temperature,
    reasoning: true,
    tool_call: true,
    attachment: true,
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context, ...(maxInput === undefined ? {} : { input: maxInput }), output: 128_000 },
    cost: { input, output, cache_read, cache_write },
  };
}

export function offlineModelConfig(models: readonly string[]) {
  const providers: Record<string, { models: Record<string, ReturnType<typeof model>> }> = {};
  for (const id of models) {
    const { providerID, modelID } = parseModel(id);
    if (!Object.hasOwn(entries, providerID)) continue;
    const known: Partial<Record<string, ReturnType<typeof model>>> =
      entries[providerID as keyof typeof entries];
    if (!Object.hasOwn(known, modelID)) continue;
    const entry = known[modelID];
    if (!entry) continue;
    providers[providerID] ??= { models: {} };
    providers[providerID].models[modelID] = entry;
  }
  return providers;
}
