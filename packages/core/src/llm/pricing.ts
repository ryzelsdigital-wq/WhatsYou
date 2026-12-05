// Approximate USD per 1M tokens -> microdollars (1 USD = 1_000_000 micros)
const MODEL_RATES_PER_1M: Record<string, { inputUsd: number; outputUsd: number }> = {
  'gpt-4o-mini': { inputUsd: 0.15, outputUsd: 0.6 },
  'gpt-4o': { inputUsd: 2.5, outputUsd: 10 },
  'gpt-4.1-mini': { inputUsd: 0.4, outputUsd: 1.6 },
  'text-embedding-3-small': { inputUsd: 0.02, outputUsd: 0 },
  'gemini-2.5-flash': { inputUsd: 0.15, outputUsd: 0.6 },
  'gemini-2.5-pro': { inputUsd: 1.25, outputUsd: 10 },
  'gemini-embedding-001': { inputUsd: 0.01, outputUsd: 0 },
  'claude-3-5-haiku-latest': { inputUsd: 0.8, outputUsd: 4 },
  'claude-3-7-sonnet-latest': { inputUsd: 3, outputUsd: 15 },
};

export function estimateTokenCostMicros(params: {
  model: string;
  tokensInput: number;
  tokensOutput: number;
}): number {
  const rate = MODEL_RATES_PER_1M[params.model] ?? { inputUsd: 0.5, outputUsd: 1.5 };
  const inputCost = (Math.max(0, params.tokensInput) / 1_000_000) * rate.inputUsd;
  const outputCost = (Math.max(0, params.tokensOutput) / 1_000_000) * rate.outputUsd;
  return Math.max(0, Math.round((inputCost + outputCost) * 1_000_000));
}
