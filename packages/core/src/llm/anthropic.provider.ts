import type { ChatCompletionParams, ChatCompletionResult, LlmClient } from './llm.types';

export class AnthropicProvider implements LlmClient {
  readonly provider = 'ANTHROPIC' as const;

  constructor(private readonly apiKey: string) {}

  async chatComplete(params: ChatCompletionParams): Promise<ChatCompletionResult> {
    const model = params.model || 'claude-3-5-haiku-latest';
    const systemText = params.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');

    const messages = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens ?? 700,
        temperature: params.temperature ?? 0.2,
        ...(systemText ? { system: systemText } : {}),
        messages,
      }),
    });

    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(`Anthropic chat error (${res.status}): ${data.error?.message ?? 'Request failed'}`);
    }

    const text =
      data.content
        ?.filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('') ?? '';

    return {
      text,
      tokensInput: data.usage?.input_tokens ?? 0,
      tokensOutput: data.usage?.output_tokens ?? 0,
      model,
    };
  }
}

