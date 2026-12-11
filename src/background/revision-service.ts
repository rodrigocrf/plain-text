import type { AIProvider, ConnectionCheckOutput, RevisionOutput } from '@/core/ai/ai-provider';
import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { detectSensitiveContent } from '@/core/security/sensitive-content';
import {
  packTextChunks,
  reassembleChunks,
  splitIntoCacheableUnits,
  splitIntoParagraphs,
  type TextChunk,
} from '@/core/text/chunker';
import { countCorrections } from '@/core/text/diff-counter';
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
const CHUNK_CACHE_MAX_ENTRIES = 64;
const VOLATILE_CACHE_TTL_MS = 5 * 60 * 1_000;
const MAX_CONCURRENT_CHUNKS = 3;

interface CachedChunkValue {
  readonly correctedText: string;
  readonly correctionCount: number;
}

interface ChunkOutcome {
  readonly chunk: TextChunk;
  readonly correctionCount: number;
}

type PlannedChunkItem =
  | { readonly kind: 'resolved'; readonly chunk: TextChunk; readonly correctionCount: number }
  | { readonly kind: 'pending'; readonly chunk: TextChunk };

class VolatileTtlCache<T> {
  private readonly entries = new Map<string, { readonly value: T; readonly expiresAtMs: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number, ttlMs: number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  public get(key: string): T | null {
    const entry = this.entries.get(key);
    if (!entry) {
      return null;
    }
    if (Date.now() > entry.expiresAtMs) {
      this.entries.delete(key);
      return null;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  public set(key: string, value: T): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, { value, expiresAtMs: Date.now() + this.ttlMs });
  }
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

function buildTextCacheKey(
  providerId: ProviderId,
  language: SupportedLanguage,
  text: string
): string {
  return `${providerId}:${language}:${text}`;
}

function cacheChunkPair(
  cache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  originalText: string,
  correctedText: string,
  correctionCount: number
): void {
  cache.set(buildTextCacheKey(providerId, language, originalText), {
    correctedText,
    correctionCount,
  });
  if (correctedText !== originalText) {
    cache.set(buildTextCacheKey(providerId, language, correctedText), {
      correctedText,
      correctionCount: 0,
    });
  }
}

function seedParagraphCacheEntries(
  cache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  originalText: string,
  correctedText: string
): void {
  const origParagraphs = splitIntoParagraphs(originalText);
  if (origParagraphs.length <= 1) {
    return;
  }
  const corrParagraphs = splitIntoParagraphs(correctedText);
  if (corrParagraphs.length !== origParagraphs.length) {
    return;
  }
  for (let i = 0; i < origParagraphs.length; i += 1) {
    const orig = origParagraphs[i]?.text ?? '';
    const corr = corrParagraphs[i]?.text ?? '';
    if (orig.trim().length > 0 && corr.trim().length > 0) {
      cacheChunkPair(cache, providerId, language, orig, corr, countCorrections(orig, corr));
    }
  }
}

function flushPendingUnits(pendingRun: TextChunk[], target: PlannedChunkItem[]): void {
  if (pendingRun.length === 0) {
    return;
  }
  for (const packed of packTextChunks(pendingRun, CHUNK_TARGET_CHARS)) {
    target.push({ kind: 'pending', chunk: packed });
  }
  pendingRun.length = 0;
}

function planRevisionChunks(
  text: string,
  providerId: ProviderId,
  language: SupportedLanguage,
  chunkCache: VolatileTtlCache<CachedChunkValue>
): PlannedChunkItem[] {
  const units = splitIntoCacheableUnits(text, CHUNK_TARGET_CHARS);
  const plan: PlannedChunkItem[] = [];
  const pendingRun: TextChunk[] = [];

  for (const unit of units) {
    if (unit.text.trim().length === 0) {
      flushPendingUnits(pendingRun, plan);
      plan.push({ kind: 'resolved', chunk: unit, correctionCount: 0 });
      continue;
    }
    const cached = chunkCache.get(buildTextCacheKey(providerId, language, unit.text));
    if (cached) {
      flushPendingUnits(pendingRun, plan);
      plan.push({
        kind: 'resolved',
        chunk: { text: cached.correctedText, separatorAfter: unit.separatorAfter },
        correctionCount: cached.correctionCount,
      });
      continue;
    }
    pendingRun.push(unit);
  }
  flushPendingUnits(pendingRun, plan);
  return plan;
}

async function reviseSingleChunk(
  provider: AIProvider,
  chunk: TextChunk,
  index: number,
  totalChunks: number,
  params: ReviseTextParams,
  signal: AbortSignal,
  chunkCache: VolatileTtlCache<CachedChunkValue>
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
  cacheChunkPair(
    chunkCache,
    provider.id,
    params.language,
    chunk.text,
    res.value.correctedText,
    res.value.correctionCount
  );
  seedParagraphCacheEntries(
    chunkCache,
    provider.id,
    params.language,
    chunk.text,
    res.value.correctedText
  );
  return ok({
    chunk: { text: res.value.correctedText, separatorAfter: chunk.separatorAfter },
    correctionCount: res.value.correctionCount,
  });
}

async function resolvePendingChunks(
  provider: AIProvider,
  pendingChunks: readonly TextChunk[],
  params: ReviseTextParams,
  controller: AbortController,
  chunkCache: VolatileTtlCache<CachedChunkValue>
): Promise<Result<ChunkOutcome[], RevisionError>> {
  const outcomes: ChunkOutcome[] = [];
  for (let offset = 0; offset < pendingChunks.length; offset += MAX_CONCURRENT_CHUNKS) {
    const batch = pendingChunks.slice(offset, offset + MAX_CONCURRENT_CHUNKS);
    const batchResults = await Promise.all(
      batch.map((chunk, idx) =>
        reviseSingleChunk(
          provider,
          chunk,
          offset + idx,
          pendingChunks.length,
          params,
          controller.signal,
          chunkCache
        )
      )
    );
    for (const item of batchResults) {
      if (!item.ok) {
        controller.abort();
        return item;
      }
      outcomes.push(item.value);
    }
  }
  return ok(outcomes);
}

function assemblePlannedResult(
  plan: readonly PlannedChunkItem[],
  pendingOutcomes: readonly ChunkOutcome[],
  providerId: ProviderId
): RevisionOutput {
  const revisedChunks: TextChunk[] = [];
  let totalCorrections = 0;
  let pendingIdx = 0;

  for (const item of plan) {
    if (item.kind === 'resolved') {
      revisedChunks.push(item.chunk);
      totalCorrections += item.correctionCount;
      continue;
    }
    const outcome = pendingOutcomes[pendingIdx];
    pendingIdx += 1;
    if (outcome) {
      revisedChunks.push(outcome.chunk);
      totalCorrections += outcome.correctionCount;
    }
  }

  return {
    correctedText: reassembleChunks(revisedChunks),
    providerId,
    correctionCount: totalCorrections,
  };
}

export class RevisionService {
  private readonly deps: RevisionServiceDeps;
  private readonly volatileCache = new VolatileTtlCache<RevisionOutput>(
    VOLATILE_CACHE_MAX_ENTRIES,
    VOLATILE_CACHE_TTL_MS
  );
  private readonly chunkCache = new VolatileTtlCache<CachedChunkValue>(
    CHUNK_CACHE_MAX_ENTRIES,
    VOLATILE_CACHE_TTL_MS
  );
  private readonly inFlightRevisions = new Map<
    string,
    Promise<Result<RevisionOutput, RevisionError>>
  >();

  constructor(deps: RevisionServiceDeps) {
    this.deps = deps;
  }

  public async warmup(): Promise<void> {
    await Promise.all([
      this.deps.storage.warmup ? this.deps.storage.warmup() : this.deps.storage.getSettings(),
      this.deps.rateLimiter.warmup(),
    ]);
  }

  private writeFullTextCache(
    providerId: ProviderId,
    language: SupportedLanguage,
    originalText: string,
    output: RevisionOutput
  ): void {
    this.volatileCache.set(buildTextCacheKey(providerId, language, originalText), output);
    if (output.correctedText !== originalText) {
      this.volatileCache.set(buildTextCacheKey(providerId, language, output.correctedText), {
        ...output,
        correctionCount: 0,
      });
    }
  }

  private async runUncachedProviderRevision(
    settings: ExtensionSettings,
    params: ReviseTextParams
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const plan = planRevisionChunks(
      params.text,
      settings.activeProvider,
      params.language,
      this.chunkCache
    );
    const pendingChunks = plan
      .filter((item): item is Extract<PlannedChunkItem, { readonly kind: 'pending' }> => {
        return item.kind === 'pending';
      })
      .map((item) => item.chunk);

    if (pendingChunks.length === 0) {
      const assembled = assemblePlannedResult(plan, [], settings.activeProvider);
      this.writeFullTextCache(settings.activeProvider, params.language, params.text, assembled);
      return ok(assembled);
    }

    const rateDecision = await this.deps.rateLimiter.tryConsume();
    if (!rateDecision.allowed) {
      return err(createRevisionError('RATE_LIMITED', true, rateDecision.retryAfterMs));
    }

    const providerResult = await this.buildProvider(settings.activeProvider);
    if (!providerResult.ok) {
      return providerResult;
    }

    const controller = new AbortController();
    const resolved = await resolvePendingChunks(
      providerResult.value,
      pendingChunks,
      params,
      controller,
      this.chunkCache
    );
    if (!resolved.ok) {
      return resolved;
    }

    const assembled = assemblePlannedResult(plan, resolved.value, providerResult.value.id);
    this.writeFullTextCache(settings.activeProvider, params.language, params.text, assembled);
    return ok(assembled);
  }

  private executeProviderRevision(
    settings: ExtensionSettings,
    params: ReviseTextParams
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const cacheKey = buildTextCacheKey(settings.activeProvider, params.language, params.text);
    const cached = this.volatileCache.get(cacheKey);
    if (cached) {
      return Promise.resolve(ok(cached));
    }

    const inFlight = this.inFlightRevisions.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const promise = this.runUncachedProviderRevision(settings, params).finally(() => {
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
