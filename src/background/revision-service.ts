import type { AIProvider, ConnectionCheckOutput, RevisionOutput } from '@/core/ai/ai-provider';
import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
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

const VOLATILE_CACHE_MAX_ENTRIES = 24;
const VOLATILE_CACHE_TTL_MS = 5 * 60 * 1_000;
const MAX_CONCURRENT_CHUNKS = 3;

interface CachedRevisionEntry {
  readonly output: RevisionOutput;
  readonly expiresAtMs: number;
}

interface ChunkOutcome {
  readonly chunk: TextChunk;
  readonly correctionCount: number;
}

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

async function reviseSingleChunk(
  provider: AIProvider,
  chunk: TextChunk,
  index: number,
  totalChunks: number,
  params: ReviseTextParams,
  signal: AbortSignal
): Promise<Result<ChunkOutcome, RevisionError>> {
  if (chunk.text.trim().length === 0) {
    return ok({ chunk, correctionCount: 0 });
  }
  const chunkRequestId =
    totalChunks > 1 ? `${params.requestId}_c${String(index + 1)}` : params.requestId;
  const res = await provider.revise(
    { text: chunk.text, language: params.language, requestId: chunkRequestId },
    signal
  );
  if (!res.ok) {
    return res;
  }
  return ok({
    chunk: { text: res.value.correctedText, separatorAfter: chunk.separatorAfter },
    correctionCount: res.value.correctionCount,
  });
}

async function runChunkedRevision(
  provider: AIProvider,
  params: ReviseTextParams,
  controller: AbortController
): Promise<Result<RevisionOutput, RevisionError>> {
  const chunks = splitTextIntoChunks(params.text, CHUNK_TARGET_CHARS);
  const revisedChunks: TextChunk[] = [];
  let totalCorrections = 0;

  for (let offset = 0; offset < chunks.length; offset += MAX_CONCURRENT_CHUNKS) {
    const batch = chunks.slice(offset, offset + MAX_CONCURRENT_CHUNKS);
    const batchResults = await Promise.all(
      batch.map((chunk, idx) =>
        reviseSingleChunk(provider, chunk, offset + idx, chunks.length, params, controller.signal)
      )
    );
    for (const item of batchResults) {
      if (!item.ok) {
        controller.abort();
        return item;
      }
      revisedChunks.push(item.value.chunk);
      totalCorrections += item.value.correctionCount;
    }
  }

  return ok({
    correctedText: reassembleChunks(revisedChunks),
    providerId: provider.id,
    correctionCount: totalCorrections,
  });
}

export class RevisionService {
  private readonly deps: RevisionServiceDeps;
  private readonly volatileCache = new Map<string, CachedRevisionEntry>();
  private readonly inFlightRevisions = new Map<
    string,
    Promise<Result<RevisionOutput, RevisionError>>
  >();

  constructor(deps: RevisionServiceDeps) {
    this.deps = deps;
  }

  private buildCacheKey(providerId: ProviderId, language: SupportedLanguage, text: string): string {
    return `${providerId}:${language}:${text}`;
  }

  private readCachedRevision(key: string): RevisionOutput | null {
    const entry = this.volatileCache.get(key);
    if (!entry) {
      return null;
    }
    if (Date.now() > entry.expiresAtMs) {
      this.volatileCache.delete(key);
      return null;
    }
    return entry.output;
  }

  private writeCachedRevision(key: string, output: RevisionOutput): void {
    if (this.volatileCache.size >= VOLATILE_CACHE_MAX_ENTRIES) {
      const oldestKey = this.volatileCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.volatileCache.delete(oldestKey);
      }
    }
    this.volatileCache.set(key, {
      output,
      expiresAtMs: Date.now() + VOLATILE_CACHE_TTL_MS,
    });
  }

  private async runUncachedProviderRevision(
    settings: ExtensionSettings,
    params: ReviseTextParams,
    cacheKey: string
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const rateDecision = await this.deps.rateLimiter.tryConsume();
    if (!rateDecision.allowed) {
      return err(createRevisionError('RATE_LIMITED', true, rateDecision.retryAfterMs));
    }

    const providerResult = await this.buildProvider(settings.activeProvider);
    if (!providerResult.ok) {
      return providerResult;
    }

    const controller = new AbortController();
    const result = await runChunkedRevision(providerResult.value, params, controller);
    if (result.ok) {
      this.writeCachedRevision(cacheKey, result.value);
    }
    return result;
  }

  private executeProviderRevision(
    settings: ExtensionSettings,
    params: ReviseTextParams
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const cacheKey = this.buildCacheKey(settings.activeProvider, params.language, params.text);
    const cached = this.readCachedRevision(cacheKey);
    if (cached) {
      return Promise.resolve(ok(cached));
    }

    const inFlight = this.inFlightRevisions.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const promise = this.runUncachedProviderRevision(settings, params, cacheKey).finally(() => {
      this.inFlightRevisions.delete(cacheKey);
    });
    this.inFlightRevisions.set(cacheKey, promise);
    return promise;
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

    return this.executeProviderRevision(settings, params);
  }

  public async testProviderConnection(
    providerId: ProviderId
  ): Promise<Result<ConnectionCheckOutput, RevisionError>> {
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
    const [geminiApiKey, geminiModelId] =
      providerId === 'gemini'
        ? await Promise.all([
            this.deps.storage.getGeminiApiKey(),
            this.deps.storage.getGeminiModelId(),
          ])
        : [null, null];

    return createAIProvider(providerId, {
      geminiApiKey,
      geminiModelId,
      onGeminiModelResolved: (modelId) => this.deps.storage.saveGeminiModelId(modelId),
      ...(this.deps.fetchImpl ? { fetchImpl: this.deps.fetchImpl } : {}),
      ...(this.deps.sleepImpl ? { sleepImpl: this.deps.sleepImpl } : {}),
      ...(this.deps.timeoutMs !== undefined ? { timeoutMs: this.deps.timeoutMs } : {}),
      ...(this.deps.maxRetries !== undefined ? { maxRetries: this.deps.maxRetries } : {}),
    });
  }
}
