export type LlmProviderName = 'OPENAI' | 'GEMINI' | 'ANTHROPIC';

export interface ChatMessageInput {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionParams {
  model: string;
  messages: ChatMessageInput[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

export interface ChatCompletionResult {
  text: string;
  tokensInput: number;
  tokensOutput: number;
  model: string;
}

export interface EmbeddingResult {
  vectors: number[][];
  tokensInput: number;
  model: string;
}

export interface AudioTranscriptionParams {
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  model?: string;
}

export interface AudioTranscriptionResult {
  text: string;
  tokensInput: number;
  tokensOutput: number;
  model: string;
}

export interface LlmClient {
  readonly provider: LlmProviderName;
  chatComplete(params: ChatCompletionParams): Promise<ChatCompletionResult>;
  embedTexts?(texts: string[], model?: string): Promise<EmbeddingResult>;
  transcribeAudio?(params: AudioTranscriptionParams): Promise<AudioTranscriptionResult>;
}

export function extractJsonFromText(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const firstBracket = trimmed.indexOf('[');
  const start =
    firstBrace === -1
      ? firstBracket
      : firstBracket === -1
        ? firstBrace
        : Math.min(firstBrace, firstBracket);
  if (start > 0) {
    return trimmed.slice(start);
  }
  return trimmed;
}

