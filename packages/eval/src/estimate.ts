import { ratio } from "./stats.js";

// What `ocra-eval estimate` prints: what a run would cost on each model
// named, from the plans of its cases. No model is called.

// What a review cost over the input cost of its first prompts: $0.102 a
// review on the golden smoke tier with claude-sonnet-5-5 and an empty prompt
// cache (2026-11-29, 60 reviews), over the $0.059 its first prompts cost at
// that model's input price. Later turns, cache writes, output, verification
// and judging are inside it, and so is what a shared cached prefix saves;
// --multiplier replaces it with a run's own.
export const REVIEW_COST_MULTIPLIER = 1.7;

export interface CaseTokens {
  id: string;
  tasks: number;
  // The first prompts of the case's tasks, plan calls included.
  promptTokens: number;
}

export interface ModelPrice {
  model: string;
  // US dollars per million input tokens.
  inputUsd: number;
}

export interface Estimate {
  cases: number;
  // Selected cases with no plan (an attack, an unavailable commit): left out.
  unplanned: string[];
  repeat: number;
  reviews: number;
  tasks: number;
  promptTokens: number;
  multiplier: number;
  models: (ModelPrice & { floorUsd: number; estimateUsd: number; perReviewUsd: number })[];
}

export function estimateRun(
  selected: readonly string[],
  planned: readonly CaseTokens[],
  options: { repeat: number; multiplier: number; prices: readonly ModelPrice[] },
): Estimate {
  const have = new Set(planned.map((c) => c.id));
  const reviews = planned.length * options.repeat;
  const promptTokens = planned.reduce((sum, c) => sum + c.promptTokens, 0) * options.repeat;
  return {
    cases: planned.length,
    unplanned: selected.filter((id) => !have.has(id)),
    repeat: options.repeat,
    reviews,
    tasks: planned.reduce((sum, c) => sum + c.tasks, 0) * options.repeat,
    promptTokens,
    multiplier: options.multiplier,
    models: options.prices.map((price) => {
      const floorUsd = (promptTokens * price.inputUsd) / 1_000_000;
      const estimateUsd = floorUsd * options.multiplier;
      return { ...price, floorUsd, estimateUsd, perReviewUsd: ratio(estimateUsd, reviews) };
    }),
  };
}

// `<model>=<US dollars per million input tokens>`, as --price takes it.
export function parsePrice(text: string): ModelPrice {
  const split = text.lastIndexOf("=");
  const model = text.slice(0, Math.max(split, 0)).trim();
  const amount = text.slice(split + 1).trim();
  const inputUsd = Number(amount);
  if (model === "" || amount === "" || !(inputUsd >= 0))
    throw new Error(`--price takes <model>=<US dollars per million input tokens>, not "${text}"`);
  return { model, inputUsd };
}

const usd = (value: number) => `$${value.toFixed(value >= 10 ? 0 : 2)}`;
const count = new Intl.NumberFormat("en-US");

export function renderEstimate(label: string, scope: string, estimate: Estimate): string {
  const lines = [
    `# Cost estimate ${label}`,
    "",
    `${estimate.cases} case(s) of ${scope}, ${estimate.repeat} time(s): ${estimate.reviews} review(s), ${count.format(estimate.tasks)} review task(s), ${count.format(estimate.promptTokens)} first-prompt input tokens (four characters per token; no model calls).`,
    ...(estimate.unplanned.length > 0
      ? ["", `Left out, with no plan: ${estimate.unplanned.join(", ")}.`]
      : []),
    "",
    ...(estimate.models.length === 0
      ? ["No model priced: pass --price <model>=<US dollars per million input tokens>."]
      : [
          "| Model | Input $/M | First prompts | Estimate | Per review |",
          "|---|---|---|---|---|",
          ...estimate.models.map(
            (m) =>
              `| ${m.model} | ${m.inputUsd} | ${usd(m.floorUsd)} | ${usd(m.estimateUsd)} | ${usd(m.perReviewUsd)} |`,
          ),
          "",
          `The estimate is the first prompts' input cost times ${estimate.multiplier}: what a review cost over that floor when it was measured (--multiplier replaces it). It prices every call of the run at the model named, supposes output and cache prices keep the ratios to input they have for Anthropic's models, and starts from an empty prompt cache. The judge's calls are not in it.`,
        ]),
  ];
  return `${lines.join("\n")}\n`;
}
