import type { AIProvider } from '@/core/ai/ai-provider';
import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { ChromeBuiltInProvider } from '@/providers/chrome-builtin-provider';
import { GeminiProvider } from '@/providers/gemini-provider';
import type { FetchLike } from '@/providers/http-client';
import type { ProviderId } from '@/shared/constants';

export interface ProviderFactoryDeps {
  readonly geminiApiKey: string | null;
  readonly geminiModelId?: string | null;
  readonly onGeminiModelResolved?: (modelId: string) => Promise<void> | void;
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryOnRateLimit?: boolean;
}

interface SharedProviderTransportOptions {
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryOnRateLimit?: boolean;
}

function extractTransportOptions(deps: ProviderFactoryDeps): SharedProviderTransportOptions {
  return {
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps.sleepImpl ? { sleepImpl: deps.sleepImpl } : {}),
    ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
    ...(deps.maxRetries !== undefined ? { maxRetries: deps.maxRetries } : {}),
    ...(deps.retryOnRateLimit !== undefined ? { retryOnRateLimit: deps.retryOnRateLimit } : {}),
  };
}

export function createAIProvider(
  providerId: ProviderId,
  deps: ProviderFactoryDeps
): Result<AIProvider, RevisionError> {
  const transport = extractTransportOptions(deps);

  if (providerId === 'gemini') {
    if (!deps.geminiApiKey) {
      return err(createRevisionError('API_KEY_MISSING', false));
    }
    return ok(
      new GeminiProvider({
        apiKey: deps.geminiApiKey,
        ...(deps.geminiModelId ? { modelId: deps.geminiModelId } : {}),
        ...(deps.onGeminiModelResolved ? { onModelResolved: deps.onGeminiModelResolved } : {}),
        ...transport,
      })
    );
  }

  return ok(new ChromeBuiltInProvider());
}
