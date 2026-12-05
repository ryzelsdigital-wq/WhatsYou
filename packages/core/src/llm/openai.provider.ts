import type {
  AudioTranscriptionParams,
  AudioTranscriptionResult,
  ChatCompletionParams,
  ChatCompletionResult,
  EmbeddingResult,
  LlmClient,
} from './llm.types';

export class OpenAiProvider implements LlmClient {
  readonly provider = 'OPENAI' as const;

  constructor(private readonly apiKey: string) {}

  async chatComplete(params: ChatCompletionParams): Promise<ChatCompletionResult> {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model || 'gpt-4o-mini',
        messages: params.messages,
        temperature: params.temperature ?? 0.2,
        max_tokens: params.maxTokens ?? 700,
        ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(`OpenAI chat error (${res.status}): ${data.error?.message ?? 'Request failed'}`);
    }

    return {
      text: data.choices?.[0]?.message?.content ?? '',
      tokensInput: data.usage?.prompt_tokens ?? 0,
      tokensOutput: data.usage?.completion_tokens ?? 0,
      model: params.model || 'gpt-4o-mini',
    };
  }

  async embedTexts(texts: string[], model = 'text-embedding-3-small'): Promise<EmbeddingResult> {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: texts,
        dimensions: 1536,
      }),
    });

    const data = (await res.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
      usage?: { prompt_tokens?: number };
      error?: { message?: string };
    };

    if (!res.ok || !data.data) {
      throw new Error(`OpenAI embeddings error (${res.status}): ${data.error?.message ?? 'Request failed'}`);
    }

    const sorted = [...data.data].sort((a, b) => a.index - b.index);
    return {
      vectors: sorted.map((d) => d.embedding),
      tokensInput: data.usage?.prompt_tokens ?? 0,
      model,
    };
  }

  async transcribeAudio(params: AudioTranscriptionParams): Promise<AudioTranscriptionResult> {
    const model = params.model || 'whisper-1';
    const cleanMime = params.mimeType.split(';')[0]?.trim() || 'audio/ogg';
    const formData = new FormData();
    formData.append('model', model);
    formData.append(
      'file',
      new Blob([new Uint8Array(params.audioBuffer)], { type: cleanMime }),
      params.fileName || 'voice.ogg',
    );

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: formData,
    });

    const data = (await res.json()) as {
      text?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(
        `OpenAI transcription error (${res.status}): ${data.error?.message ?? 'Request failed'}`,
      );
    }

    return {
      text: (data.text ?? '').trim(),
      tokensInput: 0,
      tokensOutput: 0,
      model,
    };
  }
}

