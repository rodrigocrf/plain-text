import type { AIProvider, RevisionOutput } from '@/core/ai/ai-provider';
import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
  type RevisionErrorCode,
} from '@/core/errors/app-error';
import { detectSensitiveContent } from '@/core/security/sensitive-content';
import { reassembleChunks, splitTextIntoChunks, type TextChunk } from '@/core/text/chunker';
import type { SlidingWindowRateLimiter } from '@/background/rate-limiter';
import type { StorageService } from '@/background/storage-service';
import type { FetchLike } from '@/providers/http-client';
import { createAIProvider } from '@/providers/provider-registry';
import {
  CHUNK_TARGET_CHARS,
  REQUEST_TIMEOUT_MS,
  type ProviderId,
  type SupportedLanguage,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import {
  hasActiveConsent,
  isHostnameDisabled,
  type ExtensionSettings,
} from '@/shared/storage-schema';

const FALLBACK_TRIGGER_CODES = new Set<RevisionErrorCode>([
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
  'TIMEOUT',
  'NETWORK_ERROR',
]);

export interface ReviseTextParams {
  readonly requestId: string;
  readonly text: string;
  readonly language: SupportedLanguage;
  readonly senderHostname: string;
}

export interface RevisionServiceDeps {
  readonly storage: StorageService;
  readonly rateLimiter: SlidingWindowRateLimiter;
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

async function runChunkedRevision(
  provider: AIProvider,
  params: ReviseTextParams,
  signal: AbortSignal
): Promise<Result<RevisionOutput, RevisionError>> {
  const chunks = splitTextIntoChunks(params.text, CHUNK_TARGET_CHARS);
  const revisedChunks: TextChunk[] = [];
  let totalCorrections = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (!chunk) {
      continue;
    }
    if (chunk.text.trim().length === 0) {
      revisedChunks.push(chunk);
      continue;
    }

    const chunkRequestId =
      chunks.length > 1 ? `${params.requestId}_c${String(i + 1)}` : params.requestId;
    const chunkResult = await provider.revise(
      { text: chunk.text, language: params.language, requestId: chunkRequestId },
      signal
    );
    if (!chunkResult.ok) {
      return chunkResult;
    }

    revisedChunks.push({
      text: chunkResult.value.correctedText,
      separatorAfter: chunk.separatorAfter,
    });
    totalCorrections += chunkResult.value.correctionCount;
  }

  return ok({
    correctedText: reassembleChunks(revisedChunks),
    providerId: provider.id,
    correctionCount: totalCorrections,
  });
}

function shouldAttemptLanguageToolFallback(
  settings: ExtensionSettings,
  failedError: RevisionError
): boolean {
  return (
    settings.activeProvider !== 'languagetool' &&
    settings.enableLanguageToolFallback &&
    hasActiveConsent(settings, 'languagetool') &&
    FALLBACK_TRIGGER_CODES.has(failedError.code)
  );
}

export class RevisionService {
  private readonly deps: RevisionServiceDeps;

  constructor(deps: RevisionServiceDeps) {
    this.deps = deps;
  }

  public async reviseText(
    params: ReviseTextParams
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const settings = await this.deps.storage.getSettings();
    if (isHostnameDisabled(params.senderHostname, settings.disabledDomains)) {
      return err(createRevisionError('SENSITIVE_FIELD_BLOCKED', false));
    }

    const contentCheck = detectSensitiveContent(params.text);
    if (!contentCheck.safe) {
      logSafe('warn', {
        event: 'sensitive_content_blocked',
        requestId: params.requestId,
        errorCode: contentCheck.reason,
      });
      return err(createRevisionError('SENSITIVE_CONTENT_DETECTED', false));
    }

    const preflightError = this.validateProviderPreflight(settings);
    if (preflightError) {
      return err(preflightError);
    }

    const rateDecision = await this.deps.rateLimiter.tryConsume();
    if (!rateDecision.allowed) {
      return err(createRevisionError('RATE_LIMITED', true, rateDecision.retryAfterMs));
    }

    return this.executeWithOptionalFallback(settings, params);
  }

  public async testProviderConnection(
    providerId: ProviderId
  ): Promise<Result<void, RevisionError>> {
    const providerResult = await this.buildProvider(providerId);
    if (!providerResult.ok) {
      return providerResult;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.deps.timeoutMs ?? REQUEST_TIMEOUT_MS);

    try {
      return await providerResult.value.testConnection(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  private validateProviderPreflight(settings: ExtensionSettings): RevisionError | null {
    if (settings.activeProvider === 'chrome-builtin') {
      return createRevisionError('PROVIDER_DISABLED', false);
    }
    if (!hasActiveConsent(settings, settings.activeProvider)) {
      return createRevisionError('CONSENT_REQUIRED', false);
    }
    return null;
  }

  private async buildProvider(providerId: ProviderId): Promise<Result<AIProvider, RevisionError>> {
    const geminiApiKey = providerId === 'gemini' ? await this.deps.storage.getGeminiApiKey() : null;
    return createAIProvider(providerId, {
      geminiApiKey,
      ...(this.deps.fetchImpl ? { fetchImpl: this.deps.fetchImpl } : {}),
      ...(this.deps.sleepImpl ? { sleepImpl: this.deps.sleepImpl } : {}),
      ...(this.deps.timeoutMs !== undefined ? { timeoutMs: this.deps.timeoutMs } : {}),
      ...(this.deps.maxRetries !== undefined ? { maxRetries: this.deps.maxRetries } : {}),
    });
  }

  private async executeWithOptionalFallback(
    settings: ExtensionSettings,
    params: ReviseTextParams
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const primaryProvider = await this.buildProvider(settings.activeProvider);
    if (!primaryProvider.ok) {
      return primaryProvider;
    }

    const controller = new AbortController();
    const primaryResult = await runChunkedRevision(
      primaryProvider.value,
      params,
      controller.signal
    );
    if (primaryResult.ok || !shouldAttemptLanguageToolFallback(settings, primaryResult.error)) {
      return primaryResult;
    }

    logSafe('warn', {
      event: 'provider_fallback_triggered',
      requestId: params.requestId,
      providerId: 'languagetool',
      errorCode: primaryResult.error.code,
    });

    const fallbackProvider = await this.buildProvider('languagetool');
    if (!fallbackProvider.ok) {
      return primaryResult;
    }
    return runChunkedRevision(fallbackProvider.value, params, controller.signal);
  }
}
