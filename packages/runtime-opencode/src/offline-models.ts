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
