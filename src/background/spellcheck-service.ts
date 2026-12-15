import { detectSensitiveContent } from '@/core/security/sensitive-content';
import { HunspellChecker, type SpellChecker } from '@/core/spellcheck/hunspell-checker';
import { findLocalWritingIssues, hasAtLeastTwoWords } from '@/core/spellcheck/local-grammar-rules';
import type { StorageService } from '@/background/storage-service';
import { logSafe } from '@/shared/logger';
import type { SpellcheckWordSpan } from '@/shared/messages';
import { isHostnameDisabled } from '@/shared/storage-schema';

const AFF_ASSET_PATH = 'dictionaries/pt-BR.aff.gz';
const DIC_ASSET_PATH = 'dictionaries/pt-BR.dic.gz';
const LINE_CACHE_MAX_ENTRIES = 128;
const LINE_CACHE_TTL_MS = 3 * 60 * 1_000;
const MAX_TOTAL_SPELLCHECK_ISSUES = 200;

interface CachedLineSpans {
  readonly spans: readonly SpellcheckWordSpan[];
  readonly expiresAtMs: number;
}

export interface SpellcheckServiceDeps {
  readonly storage: StorageService;
  readonly loadChecker?: () => Promise<SpellChecker>;
}

async function fetchAndDecompressAsset(assetPath: string): Promise<string> {
  const url = chrome.runtime.getURL(assetPath);
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Falha ao carregar dicionário local (${String(response.status)}).`);
  }
  const decompressedStream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(decompressedStream).text();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function loadBundledPtBrChecker(): Promise<SpellChecker> {
  const startedAt = Date.now();
  const [affText, dicText] = await Promise.all([
    fetchAndDecompressAsset(AFF_ASSET_PATH),
    fetchAndDecompressAsset(DIC_ASSET_PATH),
  ]);
  // Cede o event loop antes do parse para não atrasar mensagens REVISE_TEXT concorrentes
  await yieldToEventLoop();
  const checker = new HunspellChecker(affText, dicText);
  logSafe('info', {
    event: 'local_dictionary_loaded',
    latencyMs: Date.now() - startedAt,
  });
  return checker;
}

function appendShiftedSpans(
  target: SpellcheckWordSpan[],
  lineSpans: readonly SpellcheckWordSpan[],
  offset: number
): void {
  for (const span of lineSpans) {
    if (target.length >= MAX_TOTAL_SPELLCHECK_ISSUES) {
      return;
    }
    target.push({
      start: span.start + offset,
      end: span.end + offset,
      ...(span.description !== undefined ? { description: span.description } : {}),
      ...(span.suggestion !== undefined ? { suggestion: span.suggestion } : {}),
    });
  }
}

export class SpellcheckService {
  private readonly storage: StorageService;
  private readonly loadCheckerFn: () => Promise<SpellChecker>;
  private checkerPromise: Promise<SpellChecker> | null = null;
  private readonly lineCache = new Map<string, CachedLineSpans>();

  constructor(deps: SpellcheckServiceDeps) {
    this.storage = deps.storage;
    this.loadCheckerFn = deps.loadChecker ?? loadBundledPtBrChecker;
  }

  private getOrInitChecker(): Promise<SpellChecker> {
    if (!this.checkerPromise) {
      this.checkerPromise = this.loadCheckerFn().catch((error: unknown) => {
        this.checkerPromise = null;
        throw error;
      });
    }
    return this.checkerPromise;
  }

  private checkLineWithCache(
    lineText: string,
    enforceSentenceStartCase: boolean,
    checker: SpellChecker
  ): readonly SpellcheckWordSpan[] {
    const cacheKey = `${enforceSentenceStartCase ? '1' : '0'}:${lineText}`;
    const now = Date.now();
    const cached = this.lineCache.get(cacheKey);
    if (cached && now <= cached.expiresAtMs) {
      this.lineCache.delete(cacheKey);
      this.lineCache.set(cacheKey, cached);
      return cached.spans;
    }
    if (cached) {
      this.lineCache.delete(cacheKey);
    }

    const spans = findLocalWritingIssues(lineText, checker, { enforceSentenceStartCase });
    if (this.lineCache.size >= LINE_CACHE_MAX_ENTRIES) {
      const oldestKey = this.lineCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.lineCache.delete(oldestKey);
      }
    }
    this.lineCache.set(cacheKey, { spans, expiresAtMs: now + LINE_CACHE_TTL_MS });
    return spans;
  }

  private scanIncrementalLines(text: string, checker: SpellChecker): SpellcheckWordSpan[] {
    const enforceSentenceStartCase = hasAtLeastTwoWords(text);
    const issues: SpellcheckWordSpan[] = [];
    let lineStart = 0;
    const len = text.length;

    while (lineStart <= len && issues.length < MAX_TOTAL_SPELLCHECK_ISSUES) {
      const nlIdx = text.indexOf('\n', lineStart);
      const rawEnd = nlIdx < 0 ? len : nlIdx;
      const contentEnd = rawEnd > lineStart && text[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
      const lineText = contentEnd > lineStart ? text.slice(lineStart, contentEnd) : '';

      if (lineText.trim().length > 0) {
        const lineSpans = this.checkLineWithCache(lineText, enforceSentenceStartCase, checker);
        appendShiftedSpans(issues, lineSpans, lineStart);
      }
      if (nlIdx < 0) {
        break;
      }
      lineStart = nlIdx + 1;
    }

    return issues;
  }

  public async spellcheckText(params: {
    readonly text: string;
    readonly senderHostname: string;
  }): Promise<readonly SpellcheckWordSpan[]> {
    const settings = await this.storage.getSettings();
    if (
      !settings.realtimeSpellcheckEnabled ||
      isHostnameDisabled(params.senderHostname, settings.disabledDomains)
    ) {
      return [];
    }
    if (params.text.trim().length === 0) {
      return [];
    }
    if (!detectSensitiveContent(params.text).safe) {
      return [];
    }

    const checker = await this.getOrInitChecker();
    return this.scanIncrementalLines(params.text, checker);
  }
}
