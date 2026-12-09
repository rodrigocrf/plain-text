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
import { LanguageToolProvider } from '@/providers/languagetool-provider';
import type { ProviderId } from '@/shared/constants';

export interface ProviderFactoryDeps {
  readonly geminiApiKey: string | null;
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

interface SharedProviderTransportOptions {
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

function extractTransportOptions(deps: ProviderFactoryDeps): SharedProviderTransportOptions {
  return {
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps.sleepImpl ? { sleepImpl: deps.sleepImpl } : {}),
    ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
    ...(deps.maxRetries !== undefined ? { maxRetries: deps.maxRetries } : {}),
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
    return ok(new GeminiProvider({ apiKey: deps.geminiApiKey, ...transport }));
  }

  if (providerId === 'languagetool') {
    return ok(new LanguageToolProvider(transport));
  }

  return ok(new ChromeBuiltInProvider());
}
