import { decryptAes256Gcm } from '../crypto/tokens';
import { AnthropicProvider } from './anthropic.provider';
import { GeminiProvider } from './gemini.provider';
import type { LlmClient, LlmProviderName } from './llm.types';
import { OpenAiProvider } from './openai.provider';

export interface PlatformLlmKeys {
  openaiApiKey?: string;
  geminiApiKey?: string;
  anthropicApiKey?: string;
  masterKeyHex: string;
}

export interface TenantAiCredentialRow {
  provider: LlmProviderName;
  useOwnApiKey: boolean;
  encryptedApiKey: string | null;
  apiKeyIv: string | null;
  apiKeyAuthTag: string | null;
}

function resolveTenantByokKey(
  settings: TenantAiCredentialRow,
  masterKeyHex: string,
): string | undefined {
  if (
    !settings.useOwnApiKey ||
    !settings.encryptedApiKey ||
    !settings.apiKeyIv ||
    !settings.apiKeyAuthTag
  ) {
    return undefined;
  }

  const decrypted = decryptAes256Gcm(
    {
      ciphertext: settings.encryptedApiKey,
      iv: settings.apiKeyIv,
      authTag: settings.apiKeyAuthTag,
    },
    masterKeyHex,
  ).trim();

  return decrypted || undefined;
}

export function createProviderClientForRawKey(
  provider: LlmProviderName,
  rawApiKey: string,
): LlmClient {
  const apiKey = rawApiKey.trim();
  if (!apiKey) {
    throw new Error(`Missing API key for provider ${provider}.`);
  }
  switch (provider) {
    case 'OPENAI':
      return new OpenAiProvider(apiKey);
    case 'GEMINI':
      return new GeminiProvider(apiKey);
    case 'ANTHROPIC':
      return new AnthropicProvider(apiKey);
  }
}

export function createChatProvider(
  settings: TenantAiCredentialRow,
  platformKeys: PlatformLlmKeys,
): LlmClient {
  const byokKey = resolveTenantByokKey(settings, platformKeys.masterKeyHex);
  const platformKey =
    settings.provider === 'OPENAI'
      ? platformKeys.openaiApiKey?.trim()
      : settings.provider === 'GEMINI'
        ? platformKeys.geminiApiKey?.trim()
        : platformKeys.anthropicApiKey?.trim();
  const apiKey = byokKey || platformKey;

  if (!apiKey) {
    throw new Error(
      `Missing API key for provider ${settings.provider}. Configure a tenant BYOK key in Agent Settings.`,
    );
  }

  return createProviderClientForRawKey(settings.provider, apiKey);
}

/**
 * Embeddings always standardize on 1536 dimensions (OpenAI or Gemini outputDimensionality=1536).
 * Anthropic has no native embeddings API, so Anthropic tenants transparently use platform embeddings.
 */
export function createEmbeddingProvider(
  settings: TenantAiCredentialRow,
  platformKeys: PlatformLlmKeys,
): { client: Required<Pick<LlmClient, 'embedTexts'>> & LlmClient; model: string } {
  const byokKey = resolveTenantByokKey(settings, platformKeys.masterKeyHex);

  if (settings.provider === 'GEMINI' && byokKey) {
    return { client: new GeminiProvider(byokKey), model: 'gemini-embedding-001' };
  }

  if (settings.provider === 'OPENAI' && byokKey) {
    return { client: new OpenAiProvider(byokKey), model: 'text-embedding-3-small' };
  }

  const platOpenAi = platformKeys.openaiApiKey?.trim();
  if (platOpenAi) {
    return { client: new OpenAiProvider(platOpenAi), model: 'text-embedding-3-small' };
  }

  const platGemini = platformKeys.geminiApiKey?.trim();
  if (platGemini) {
    return { client: new GeminiProvider(platGemini), model: 'gemini-embedding-001' };
  }

  throw new Error(
    'Missing embedding API key: configure an OpenAI or Gemini API key in Agent Settings.',
  );
}

/**
 * Resolves an audio transcription client (OpenAI Whisper preferred, Gemini audio fallback).
 * Returns null if no OpenAI or Gemini key is available so callers can fall back cleanly.
 */
export function createTranscriptionProvider(
  settings: TenantAiCredentialRow,
  platformKeys: PlatformLlmKeys,
): { client: Required<Pick<LlmClient, 'transcribeAudio'>> & LlmClient; model: string } | null {
  const byokKey = resolveTenantByokKey(settings, platformKeys.masterKeyHex);

  if (settings.provider === 'OPENAI' && byokKey) {
    return { client: new OpenAiProvider(byokKey), model: 'whisper-1' };
  }

  const platOpenAi = platformKeys.openaiApiKey?.trim();
  if (platOpenAi) {
    return { client: new OpenAiProvider(platOpenAi), model: 'whisper-1' };
  }

  if (settings.provider === 'GEMINI' && byokKey) {
    return { client: new GeminiProvider(byokKey), model: 'gemini-2.5-flash' };
  }

  const platGemini = platformKeys.geminiApiKey?.trim();
  if (platGemini) {
    return { client: new GeminiProvider(platGemini), model: 'gemini-2.5-flash' };
  }

  return null;
}

