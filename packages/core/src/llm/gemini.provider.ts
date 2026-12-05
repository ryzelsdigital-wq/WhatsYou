import type {
  AudioTranscriptionParams,
  AudioTranscriptionResult,
  ChatCompletionParams,
  ChatCompletionResult,
  EmbeddingResult,
  LlmClient,
} from './llm.types';

export class GeminiProvider implements LlmClient {
  readonly provider = 'GEMINI' as const;

  constructor(private readonly apiKey: string) {}

  async chatComplete(params: ChatCompletionParams): Promise<ChatCompletionResult> {
    const model = params.model || 'gemini-2.5-flash';
    const systemParts = params.messages
      .filter((m) => m.role === 'system')
      .map((m) => ({ text: m.content }));

    const contents = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
        contents,
        generationConfig: {
          temperature: params.temperature ?? 0.2,
          maxOutputTokens: params.maxTokens ?? 700,
          ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(`Gemini chat error (${res.status}): ${data.error?.message ?? 'Request failed'}`);
    }

    const text =
      data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';

    return {
      text,
      tokensInput: data.usageMetadata?.promptTokenCount ?? 0,
      tokensOutput: data.usageMetadata?.candidatesTokenCount ?? 0,
      model,
    };
  }

  async embedTexts(texts: string[], model = 'gemini-embedding-001'): Promise<EmbeddingResult> {
    const cleanModel = model.startsWith('models/') ? model : `models/${model}`;
    const url = `https://generativelanguage.googleapis.com/v1beta/${cleanModel}:batchEmbedContents?key=${encodeURIComponent(this.apiKey)}`;

    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: cleanModel,
          content: { parts: [{ text }] },
          outputDimensionality: 1536,
        })),
      }),
    });

    const data = (await res.json()) as {
      embeddings?: Array<{ values: number[] }>;
      error?: { message?: string };
    };

    if (!res.ok || !data.embeddings) {
      throw new Error(`Gemini embeddings error (${res.status}): ${data.error?.message ?? 'Request failed'}`);
    }

    return {
      vectors: data.embeddings.map((e) => e.values),
      tokensInput: 0,
      model,
    };
  }

  async transcribeAudio(params: AudioTranscriptionParams): Promise<AudioTranscriptionResult> {
    const model = params.model || 'gemini-2.5-flash';
    const cleanMime = params.mimeType.split(';')[0]?.trim() || 'audio/ogg';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe this WhatsApp voice message accurately into plain text in the original language or script (English, Urdu, or Roman Urdu). Return ONLY the transcript text.',
              },
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: params.audioBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 800,
        },
      }),
    });

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(
        `Gemini transcription error (${res.status}): ${data.error?.message ?? 'Request failed'}`,
      );
    }

    const text =
      data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';

    return {
      text: text.trim(),
      tokensInput: data.usageMetadata?.promptTokenCount ?? 0,
      tokensOutput: data.usageMetadata?.candidatesTokenCount ?? 0,
      model,
    };
  }
}

