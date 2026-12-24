import type {
  AIProvider,
  ConnectionCheckOutput,
  CorrectionExplanation,
  RevisionOutput,
} from '@/core/ai/ai-provider';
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
  splitIntoLines,
  splitIntoParagraphs,
  splitIntoSentences,
  type TextChunk,
} from '@/core/text/chunker';
import { countCorrections } from '@/core/text/diff-counter';
import { computeErrorSpansFromDiff } from '@/core/text/text-diff-hunks';
import type { SlidingWindowRateLimiter } from '@/background/rate-limiter';
import type { StorageService } from '@/background/storage-service';
import type { FetchLike } from '@/providers/http-client';
import { createAIProvider } from '@/providers/provider-registry';
import {
  CHUNK_TARGET_CHARS,
  MAX_RETRY_ATTEMPTS,
  PREVIEW_ERROR_BACKOFF_MS,
  PREVIEW_RATE_LIMIT_MAX_REQUESTS,
  PREVIEW_TRANSIENT_BACKOFF_MS,
  REALTIME_AI_PREVIEW_MAX_RETRIES,
  REALTIME_AI_PREVIEW_MIN_CHARS,
  REALTIME_AI_PREVIEW_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  type ProviderId,
  type SupportedLanguage,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import type {
  PreviewRevisionSource,
  PreviewSkipReason,
  SpellcheckWordSpan,
} from '@/shared/messages';
import {
  hasActiveConsent,
  isHostnameDisabled,
  type ExtensionSettings,
} from '@/shared/storage-schema';

const VOLATILE_CACHE_MAX_ENTRIES = 24;
const CHUNK_CACHE_MAX_ENTRIES = 128;
const VOLATILE_CACHE_TTL_MS = 5 * 60 * 1_000;
const MAX_CONCURRENT_CHUNKS = 3;
const MIN_CACHED_SINGLE_LINE_CHARS = 12;
const MIN_CACHED_SENTENCE_CHARS = 12;
const COMPLETE_SENTENCE_END_PATTERN = /[.!?…]["'”’)\]]*$/;

interface CachedChunkValue {
  readonly correctedText: string;
  readonly correctionCount: number;
  readonly explanations?: readonly CorrectionExplanation[];
}

interface ChunkOutcome {
  readonly chunk: TextChunk;
  readonly correctionCount: number;
  readonly explanations?: readonly CorrectionExplanation[];
}

type PlannedChunkItem =
  | {
      readonly kind: 'resolved';
      readonly chunk: TextChunk;
      readonly correctionCount: number;
      readonly explanations?: readonly CorrectionExplanation[];
    }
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

export interface PreviewRevisionParams extends ReviseTextParams {
  readonly senderTabId?: number;
}

export interface PreviewRevisionOutcome {
  readonly source: PreviewRevisionSource;
  readonly issues: readonly SpellcheckWordSpan[];
  readonly correctedText?: string;
  readonly skipReason?: PreviewSkipReason;
  readonly retryAfterMs?: number;
}

interface InFlightRevisionEntry {
  readonly promise: Promise<Result<RevisionOutput, RevisionError>>;
  readonly controller: AbortController;
  isExplicit: boolean;
  superseded: boolean;
}

interface ProviderRunOptions {
  readonly isPreview: boolean;
  readonly controller: AbortController;
}

interface ProviderBuildOverrides {
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryOnRateLimit?: boolean;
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
  correctionCount: number,
  explanations?: readonly CorrectionExplanation[]
): void {
  cache.set(buildTextCacheKey(providerId, language, originalText), {
    correctedText,
    correctionCount,
    ...(explanations && explanations.length > 0 ? { explanations } : {}),
  });
  if (correctedText !== originalText) {
    cache.set(buildTextCacheKey(providerId, language, correctedText), {
      correctedText,
      correctionCount: 0,
    });
  }
}

function filterExplanationsForParagraph(
  origParagraph: string,
  explanations: readonly CorrectionExplanation[] | undefined
): readonly CorrectionExplanation[] | undefined {
  if (!explanations || explanations.length === 0) {
    return undefined;
  }
  const relevant = explanations.filter(
    (exp) => exp.original.length > 0 && origParagraph.includes(exp.original)
  );
  return relevant.length > 0 ? relevant : undefined;
}

function seedUnitCachePairs(
  cache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  origUnits: readonly string[],
  corrUnits: readonly string[],
  minChars: number,
  explanations?: readonly CorrectionExplanation[]
): void {
  if (origUnits.length <= 1 || origUnits.length !== corrUnits.length) {
    return;
  }
  for (let i = 0; i < origUnits.length; i += 1) {
    const orig = origUnits[i] ?? '';
    const corr = corrUnits[i] ?? '';
    if (orig.trim().length >= minChars && corr.trim().length > 0) {
      cacheChunkPair(
        cache,
        providerId,
        language,
        orig,
        corr,
        countCorrections(orig, corr),
        filterExplanationsForParagraph(orig, explanations)
      );
    }
  }
}

function isCacheableSentencePair(orig: string, corr: string): boolean {
  const trimmedOrig = orig.trim();
  return (
    trimmedOrig.length >= MIN_CACHED_SENTENCE_CHARS &&
    COMPLETE_SENTENCE_END_PATTERN.test(trimmedOrig) &&
    corr.trim().length > 0
  );
}

function seedSentenceCachePairs(
  cache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  originalBlock: string,
  correctedBlock: string,
  explanations?: readonly CorrectionExplanation[]
): void {
  const origSentences = splitIntoSentences(originalBlock);
  const corrSentences = splitIntoSentences(correctedBlock);
  if (origSentences.length <= 1 || origSentences.length !== corrSentences.length) {
    return;
  }
  for (let i = 0; i < origSentences.length; i += 1) {
    const orig = origSentences[i]?.text ?? '';
    const corr = corrSentences[i]?.text ?? '';
    if (isCacheableSentencePair(orig, corr)) {
      cacheChunkPair(
        cache,
        providerId,
        language,
        orig,
        corr,
        countCorrections(orig, corr),
        filterExplanationsForParagraph(orig, explanations)
      );
    }
  }
}

function seedLineAndSentenceCachePairs(
  cache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  originalText: string,
  correctedText: string,
  explanations?: readonly CorrectionExplanation[]
): void {
  if (originalText.includes('\n') && correctedText.includes('\n')) {
    const origLines = originalText.split('\n');
    const corrLines = correctedText.split('\n');
    seedUnitCachePairs(
      cache,
      providerId,
      language,
      origLines,
      corrLines,
      MIN_CACHED_SINGLE_LINE_CHARS,
      explanations
    );
    if (origLines.length === corrLines.length) {
      for (let i = 0; i < origLines.length; i += 1) {
        seedSentenceCachePairs(
          cache,
          providerId,
          language,
          origLines[i] ?? '',
          corrLines[i] ?? '',
          explanations
        );
      }
    }
    return;
  }
  seedSentenceCachePairs(cache, providerId, language, originalText, correctedText, explanations);
}

function seedIncrementalCacheEntries(
  cache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  originalText: string,
  correctedText: string,
  explanations?: readonly CorrectionExplanation[]
): void {
  const origParagraphs = splitIntoParagraphs(originalText);
  if (origParagraphs.length > 1) {
    const corrParagraphs = splitIntoParagraphs(correctedText);
    seedUnitCachePairs(
      cache,
      providerId,
      language,
      origParagraphs.map((p) => p.text),
      corrParagraphs.map((p) => p.text),
      1,
      explanations
    );
    if (origParagraphs.length === corrParagraphs.length) {
      for (let i = 0; i < origParagraphs.length; i += 1) {
        seedLineAndSentenceCachePairs(
          cache,
          providerId,
          language,
          origParagraphs[i]?.text ?? '',
          corrParagraphs[i]?.text ?? '',
          explanations
        );
      }
    }
    return;
  }
  seedLineAndSentenceCachePairs(
    cache,
    providerId,
    language,
    originalText,
    correctedText,
    explanations
  );
}

function attachOuterSeparator(chunks: readonly TextChunk[], outerSeparator: string): TextChunk[] {
  if (chunks.length === 0 || outerSeparator.length === 0) {
    return [...chunks];
  }
  const last = chunks[chunks.length - 1];
  if (!last) {
    return [...chunks];
  }
  return [
    ...chunks.slice(0, -1),
    { text: last.text, separatorAfter: `${last.separatorAfter}${outerSeparator}` },
  ];
}

function hasAnyCachedSubUnit(
  subUnits: readonly TextChunk[],
  providerId: ProviderId,
  language: SupportedLanguage,
  chunkCache: VolatileTtlCache<CachedChunkValue>
): boolean {
  for (const sub of subUnits) {
    if (
      sub.text.trim().length > 0 &&
      chunkCache.get(buildTextCacheKey(providerId, language, sub.text)) !== null
    ) {
      return true;
    }
  }
  return false;
}

function expandSentencesIfCached(
  chunk: TextChunk,
  providerId: ProviderId,
  language: SupportedLanguage,
  chunkCache: VolatileTtlCache<CachedChunkValue>
): TextChunk[] | null {
  const sentences = splitIntoSentences(chunk.text);
  if (sentences.length <= 1 || !hasAnyCachedSubUnit(sentences, providerId, language, chunkCache)) {
    return null;
  }
  return attachOuterSeparator(sentences, chunk.separatorAfter);
}

function expandLinesIfCached(
  unit: TextChunk,
  providerId: ProviderId,
  language: SupportedLanguage,
  chunkCache: VolatileTtlCache<CachedChunkValue>
): TextChunk[] | null {
  const lines = attachOuterSeparator(splitIntoLines(unit.text), unit.separatorAfter);
  if (lines.length <= 1) {
    return null;
  }
  const expanded: TextChunk[] = [];
  let foundHit = false;
  for (const line of lines) {
    if (
      line.text.trim().length > 0 &&
      chunkCache.get(buildTextCacheKey(providerId, language, line.text)) !== null
    ) {
      foundHit = true;
      expanded.push(line);
      continue;
    }
    const sentenceExpansion = expandSentencesIfCached(line, providerId, language, chunkCache);
    if (sentenceExpansion) {
      foundHit = true;
      expanded.push(...sentenceExpansion);
      continue;
    }
    expanded.push(line);
  }
  return foundHit ? expanded : null;
}

function expandUnitWithCacheHits(
  unit: TextChunk,
  providerId: ProviderId,
  language: SupportedLanguage,
  chunkCache: VolatileTtlCache<CachedChunkValue>
): TextChunk[] | null {
  if (unit.text.includes('\n')) {
    return expandLinesIfCached(unit, providerId, language, chunkCache);
  }
  return expandSentencesIfCached(unit, providerId, language, chunkCache);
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

function pushLeafUnitToPlan(
  unit: TextChunk,
  providerId: ProviderId,
  language: SupportedLanguage,
  chunkCache: VolatileTtlCache<CachedChunkValue>,
  pendingRun: TextChunk[],
  plan: PlannedChunkItem[]
): void {
  if (unit.text.trim().length === 0) {
    flushPendingUnits(pendingRun, plan);
    plan.push({ kind: 'resolved', chunk: unit, correctionCount: 0 });
    return;
  }
  const cached = chunkCache.get(buildTextCacheKey(providerId, language, unit.text));
  if (cached) {
    flushPendingUnits(pendingRun, plan);
    plan.push({
      kind: 'resolved',
      chunk: { text: cached.correctedText, separatorAfter: unit.separatorAfter },
      correctionCount: cached.correctionCount,
      ...(cached.explanations ? { explanations: cached.explanations } : {}),
    });
    return;
  }
  pendingRun.push(unit);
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
    if (
      unit.text.trim().length === 0 ||
      chunkCache.get(buildTextCacheKey(providerId, language, unit.text)) !== null
    ) {
      pushLeafUnitToPlan(unit, providerId, language, chunkCache, pendingRun, plan);
      continue;
    }
    const expanded = expandUnitWithCacheHits(unit, providerId, language, chunkCache);
    if (expanded) {
      for (const subUnit of expanded) {
        pushLeafUnitToPlan(subUnit, providerId, language, chunkCache, pendingRun, plan);
      }
      continue;
    }
    pendingRun.push(unit);
  }
  flushPendingUnits(pendingRun, plan);
  return plan;
}

function recordChunkRevisionCache(
  chunkCache: VolatileTtlCache<CachedChunkValue>,
  providerId: ProviderId,
  language: SupportedLanguage,
  originalText: string,
  output: RevisionOutput
): void {
  cacheChunkPair(
    chunkCache,
    providerId,
    language,
    originalText,
    output.correctedText,
    output.correctionCount,
    output.explanations
  );
  seedIncrementalCacheEntries(
    chunkCache,
    providerId,
    language,
    originalText,
    output.correctedText,
    output.explanations
  );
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
    {
      text: chunk.text,
      language: params.language,
      requestId: chunkRequestId,
      includeExplanations: false,
    },
    signal
  );
  if (!res.ok) {
    return res;
  }
  recordChunkRevisionCache(chunkCache, provider.id, params.language, chunk.text, res.value);
  return ok({
    chunk: { text: res.value.correctedText, separatorAfter: chunk.separatorAfter },
    correctionCount: res.value.correctionCount,
    ...(res.value.explanations ? { explanations: res.value.explanations } : {}),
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
  const explanations: CorrectionExplanation[] = [];
  let totalCorrections = 0;
  let pendingIdx = 0;

  for (const item of plan) {
    if (item.kind === 'resolved') {
      revisedChunks.push(item.chunk);
      totalCorrections += item.correctionCount;
      if (item.explanations) {
        explanations.push(...item.explanations);
      }
      continue;
    }
    const outcome = pendingOutcomes[pendingIdx];
    pendingIdx += 1;
    if (outcome) {
      revisedChunks.push(outcome.chunk);
      totalCorrections += outcome.correctionCount;
      if (outcome.explanations) {
        explanations.push(...outcome.explanations);
      }
    }
  }

  return {
    correctedText: reassembleChunks(revisedChunks),
    providerId,
    correctionCount: totalCorrections,
    ...(explanations.length > 0 ? { explanations } : {}),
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
  private readonly inFlightRevisions = new Map<string, InFlightRevisionEntry>();
  private readonly tabPreviewControllers = new Map<
    number,
    { readonly cacheKey: string; readonly entry: InFlightRevisionEntry }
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
        correctedText: output.correctedText,
        providerId: output.providerId,
        correctionCount: 0,
      });
    }
  }

  private abortSupersededTabPreview(tabId: number | undefined, nextCacheKey: string): void {
    if (tabId === undefined) {
      return;
    }
    const previous = this.tabPreviewControllers.get(tabId);
    if (!previous || previous.cacheKey === nextCacheKey) {
      return;
    }
    if (!previous.entry.isExplicit) {
      previous.entry.superseded = true;
      previous.entry.controller.abort();
    }
    this.tabPreviewControllers.delete(tabId);
  }

  private extractPendingChunks(plan: readonly PlannedChunkItem[]): TextChunk[] {
    const pending: TextChunk[] = [];
    for (const item of plan) {
      if (item.kind === 'pending') {
        pending.push(item.chunk);
      }
    }
    return pending;
  }

  private resolveProviderBuildOverrides(isPreview: boolean): ProviderBuildOverrides | undefined {
    if (!isPreview) {
      return undefined;
    }
    const configuredRetries = this.deps.maxRetries ?? MAX_RETRY_ATTEMPTS;
    return {
      maxRetries: Math.min(configuredRetries, REALTIME_AI_PREVIEW_MAX_RETRIES),
      timeoutMs: Math.min(
        this.deps.timeoutMs ?? REQUEST_TIMEOUT_MS,
        REALTIME_AI_PREVIEW_TIMEOUT_MS
      ),
      retryOnRateLimit: false,
    };
  }

  private async runUncachedProviderRevision(
    settings: ExtensionSettings,
    params: ReviseTextParams,
    options: ProviderRunOptions
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const plan = planRevisionChunks(
      params.text,
      settings.activeProvider,
      params.language,
      this.chunkCache
    );
    const pendingChunks = this.extractPendingChunks(plan);

    if (pendingChunks.length === 0) {
      const assembled = assemblePlannedResult(plan, [], settings.activeProvider);
      this.writeFullTextCache(settings.activeProvider, params.language, params.text, assembled);
      return ok(assembled);
    }

    const rateDecision = await this.deps.rateLimiter.tryConsume(
      options.isPreview ? { maxRequests: PREVIEW_RATE_LIMIT_MAX_REQUESTS } : undefined
    );
    if (!rateDecision.allowed) {
      return err(createRevisionError('RATE_LIMITED', true, rateDecision.retryAfterMs));
    }

    const providerResult = await this.buildProvider(
      settings.activeProvider,
      this.resolveProviderBuildOverrides(options.isPreview)
    );
    if (!providerResult.ok) {
      return providerResult;
    }

    const resolved = await resolvePendingChunks(
      providerResult.value,
      pendingChunks,
      params,
      options.controller,
      this.chunkCache
    );
    if (!resolved.ok) {
      return resolved;
    }

    const assembled = assemblePlannedResult(plan, resolved.value, providerResult.value.id);
    this.writeFullTextCache(settings.activeProvider, params.language, params.text, assembled);
    return ok(assembled);
  }

  private startTrackedRevision(
    cacheKey: string,
    settings: ExtensionSettings,
    params: ReviseTextParams,
    isPreview: boolean,
    senderTabId?: number
  ): InFlightRevisionEntry {
    const controller = new AbortController();
    const promise = this.runUncachedProviderRevision(settings, params, {
      isPreview,
      controller,
    }).finally(() => {
      const current = this.inFlightRevisions.get(cacheKey);
      if (current?.controller === controller) {
        this.inFlightRevisions.delete(cacheKey);
      }
      if (senderTabId !== undefined) {
        const tracked = this.tabPreviewControllers.get(senderTabId);
        if (tracked?.entry.controller === controller) {
          this.tabPreviewControllers.delete(senderTabId);
        }
      }
    });

    const entry: InFlightRevisionEntry = {
      promise,
      controller,
      isExplicit: !isPreview,
      superseded: false,
    };
    this.inFlightRevisions.set(cacheKey, entry);
    if (isPreview && senderTabId !== undefined) {
      this.tabPreviewControllers.set(senderTabId, { cacheKey, entry });
    }
    return entry;
  }

  private async executeProviderRevision(
    settings: ExtensionSettings,
    params: ReviseTextParams,
    isPreview: boolean,
    senderTabId?: number
  ): Promise<{
    readonly result: Result<RevisionOutput, RevisionError>;
    readonly superseded: boolean;
  }> {
    const cacheKey = buildTextCacheKey(settings.activeProvider, params.language, params.text);
    const cached = this.volatileCache.get(cacheKey);
    if (cached) {
      return { result: ok(cached), superseded: false };
    }

    if (isPreview) {
      this.abortSupersededTabPreview(senderTabId, cacheKey);
    }

    const inFlight = this.inFlightRevisions.get(cacheKey);
    if (inFlight) {
      if (!isPreview) {
        inFlight.isExplicit = true;
      }
      const joined = await inFlight.promise;
      if (joined.ok || isPreview) {
        return { result: joined, superseded: inFlight.superseded };
      }
      // Se um preview coalescido falhou (ex.: cancelado ou limite de retries), tenta uma revisão explícita completa
      const retryEntry = this.startTrackedRevision(cacheKey, settings, params, false);
      return { result: await retryEntry.promise, superseded: false };
    }

    const entry = this.startTrackedRevision(cacheKey, settings, params, isPreview, senderTabId);
    return { result: await entry.promise, superseded: entry.superseded };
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

    const execution = await this.executeProviderRevision(settings, params, false);
    return execution.result;
  }

  public async previewRevision(params: PreviewRevisionParams): Promise<PreviewRevisionOutcome> {
    const settings = await this.deps.storage.getSettings();
    if (!this.isPreviewEligible(settings, params)) {
      return { source: 'skipped', issues: [] };
    }

    const { result, superseded } = await this.executeProviderRevision(
      settings,
      params,
      true,
      params.senderTabId
    );
    if (!result.ok) {
      return this.mapSkippedPreviewError(result.error, superseded);
    }

    return {
      source: 'ai',
      issues: computeErrorSpansFromDiff(
        params.text,
        result.value.correctedText,
        result.value.explanations
      ),
      correctedText: result.value.correctedText,
    };
  }

  private isPreviewEligible(settings: ExtensionSettings, params: PreviewRevisionParams): boolean {
    if (!settings.realtimeSpellcheckEnabled || !settings.realtimeAiPreviewEnabled) {
      return false;
    }
    if (isHostnameDisabled(params.senderHostname, settings.disabledDomains)) {
      return false;
    }
    if (params.text.trim().length < REALTIME_AI_PREVIEW_MIN_CHARS) {
      return false;
    }
    if (!detectSensitiveContent(params.text).safe) {
      return false;
    }
    return this.validateProviderPreflight(settings) === null;
  }

  private mapSkippedPreviewError(
    error: RevisionError,
    superseded: boolean
  ): PreviewRevisionOutcome {
    if (superseded) {
      return { source: 'skipped', issues: [] };
    }
    if (error.code === 'RATE_LIMITED') {
      return {
        source: 'skipped',
        issues: [],
        skipReason: 'rate_limited',
        retryAfterMs: error.retryAfterMs ?? PREVIEW_ERROR_BACKOFF_MS,
      };
    }
    if (
      error.code === 'NETWORK_ERROR' ||
      error.code === 'PROVIDER_UNAVAILABLE' ||
      error.code === 'TIMEOUT'
    ) {
      return {
        source: 'skipped',
        issues: [],
        skipReason: 'transient_error',
        retryAfterMs: PREVIEW_TRANSIENT_BACKOFF_MS,
      };
    }
    return { source: 'skipped', issues: [], skipReason: 'unavailable' };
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

  private buildProviderRetryOptions(overrides?: ProviderBuildOverrides): {
    readonly timeoutMs?: number;
    readonly maxRetries?: number;
    readonly retryOnRateLimit?: boolean;
  } {
    const timeoutMs = overrides?.timeoutMs ?? this.deps.timeoutMs;
    const maxRetries = overrides?.maxRetries ?? this.deps.maxRetries;
    const retryOnRateLimit = overrides?.retryOnRateLimit;
    return {
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(maxRetries !== undefined ? { maxRetries } : {}),
      ...(retryOnRateLimit !== undefined ? { retryOnRateLimit } : {}),
    };
  }

  private async buildProvider(
    providerId: ProviderId,
    overrides?: ProviderBuildOverrides
  ): Promise<Result<AIProvider, RevisionError>> {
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
      ...this.buildProviderRetryOptions(overrides),
    });
  }
}
