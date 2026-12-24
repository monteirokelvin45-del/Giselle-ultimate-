/**
 * Model catalogue + pricing.
 * Format is `provider:modelId`, the same convention the upstream Giselle uses
 * for its AI Gateway integration. Prices are USD per 1M tokens.
 */

export type ProviderId = "openai" | "anthropic" | "google";

export interface ModelInfo {
  /** full reference, e.g. "openai:gpt-4o-mini" */
  ref: string;
  provider: ProviderId;
  modelId: string;
  label: string;
  contextWindow: number;
  maxOutput: number;
  priceIn: number; // USD / 1M input tokens
  priceOut: number; // USD / 1M output tokens
  strengths: string[];
  /** supports vision / image input */
  vision: boolean;
}

export const MODELS: ModelInfo[] = [
  {
    ref: "openai:gpt-4o-mini",
    provider: "openai",
    modelId: "gpt-4o-mini",
    label: "GPT-4o mini",
    contextWindow: 128_000,
    maxOutput: 16_384,
    priceIn: 0.15,
    priceOut: 0.6,
    strengths: ["cheap", "fast", "general"],
    vision: true,
  },
  {
    ref: "openai:gpt-4o",
    provider: "openai",
    modelId: "gpt-4o",
    label: "GPT-4o",
    contextWindow: 128_000,
    maxOutput: 16_384,
    priceIn: 2.5,
    priceOut: 10,
    strengths: ["quality", "general", "vision"],
    vision: true,
  },
  {
    ref: "openai:gpt-4.1-mini",
    provider: "openai",
    modelId: "gpt-4.1-mini",
    label: "GPT-4.1 mini",
    contextWindow: 1_000_000,
    maxOutput: 32_768,
    priceIn: 0.4,
    priceOut: 1.6,
    strengths: ["long-context", "coding"],
    vision: true,
  },
  {
    ref: "anthropic:claude-sonnet-4-5",
    provider: "anthropic",
    modelId: "claude-sonnet-4-5",
    label: "Claude Sonnet 4.5",
    contextWindow: 200_000,
    maxOutput: 64_000,
    priceIn: 3,
    priceOut: 15,
    strengths: ["writing", "reasoning", "agents"],
    vision: true,
  },
  {
    ref: "anthropic:claude-haiku-4-5",
    provider: "anthropic",
    modelId: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    contextWindow: 200_000,
    maxOutput: 8_192,
    priceIn: 0.8,
    priceOut: 4,
    strengths: ["cheap", "fast"],
    vision: true,
  },
  {
    ref: "anthropic:claude-opus-4-5",
    provider: "anthropic",
    modelId: "claude-opus-4-5",
    label: "Claude Opus 4.5",
    contextWindow: 200_000,
    maxOutput: 32_000,
    priceIn: 5,
    priceOut: 25,
    strengths: ["max quality", "complex reasoning"],
    vision: true,
  },
  {
    ref: "google:gemini-2.5-flash",
    provider: "google",
    modelId: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    contextWindow: 1_000_000,
    maxOutput: 65_536,
    priceIn: 0.3,
    priceOut: 2.5,
    strengths: ["multimodal", "long-context", "cheap"],
    vision: true,
  },
  {
    ref: "google:gemini-2.5-pro",
    provider: "google",
    modelId: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    contextWindow: 1_000_000,
    maxOutput: 65_536,
    priceIn: 1.25,
    priceOut: 10,
    strengths: ["reasoning", "long-context"],
    vision: true,
  },
];

export const MODEL_BY_REF = new Map(MODELS.map((m) => [m.ref, m]));

export function findModel(ref: string | undefined): ModelInfo | undefined {
  if (!ref) return undefined;
  return MODEL_BY_REF.get(ref);
}

/** Rough token estimate: ~4 chars per token for latin scripts. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.round(text.length / 4));
}

/** USD cost for a model + token counts. */
export function estimateCost(ref: string, inputTokens: number, outputTokens: number): number {
  const m = findModel(ref);
  if (!m) return 0;
  return (inputTokens / 1_000_000) * m.priceIn + (outputTokens / 1_000_000) * m.priceOut;
}

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google AI",
};

export const PROVIDER_ENV_KEYS: Record<ProviderId, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GOOGLE_API_KEY",
};

export function modelsByProvider(): Record<ProviderId, ModelInfo[]> {
  const out = { openai: [], anthropic: [], google: [] } as Record<ProviderId, ModelInfo[]>;
  for (const m of MODELS) out[m.provider].push(m);
  return out;
}
