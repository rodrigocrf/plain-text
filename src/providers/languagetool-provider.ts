import type { AIProvider, RevisionInput, RevisionOutput } from '@/core/ai/ai-provider';
import { validateModelOutput } from '@/core/ai/output-validator';
import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import {
  fetchWithTimeoutAndRetry,
  type FetchLike,
  type HttpJsonResponse,
} from '@/providers/http-client';
import { isPlainRecord } from '@/shared/storage-schema';

export const LANGUAGETOOL_CHECK_URL = 'https://api.languagetool.org/v2/check';
const LANGUAGETOOL_LANGUAGES_URL = 'https://api.languagetool.org/v2/languages';

export interface LanguageToolProviderOptions {
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

interface TextReplacement {
  readonly offset: number;
  readonly length: number;
  readonly value: string;
}

function isValidSpan(offset: unknown, length: unknown, textLength: number): offset is number {
  if (typeof offset !== 'number' || typeof length !== 'number') {
    return false;
  }
  return (
    Number.isInteger(offset) &&
    Number.isInteger(length) &&
    offset >= 0 &&
    length >= 0 &&
    offset + length <= textLength
  );
}

function parseSingleMatch(raw: unknown, textLength: number): TextReplacement | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const offset = raw['offset'];
  const length = raw['length'];
  const replacements = raw['replacements'];
  if (!isValidSpan(offset, length, textLength) || typeof length !== 'number') {
    return null;
  }
  if (!Array.isArray(replacements) || replacements.length === 0) {
    return null;
  }
  const firstReplacement: unknown = replacements[0];
  if (!isPlainRecord(firstReplacement) || typeof firstReplacement['value'] !== 'string') {
    return null;
  }
  return { offset, length, value: firstReplacement['value'] };
}

function parseLanguageToolMatches(
  bodyText: string,
  textLength: number
): Result<TextReplacement[], RevisionError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (!isPlainRecord(parsed) || !Array.isArray(parsed['matches'])) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  const candidates: TextReplacement[] = [];
  for (const item of parsed['matches']) {
    const match = parseSingleMatch(item, textLength);
    if (match) {
      candidates.push(match);
    }
  }
  return ok(candidates);
}

function applyNonOverlappingReplacements(
  original: string,
  candidates: readonly TextReplacement[]
): { readonly correctedText: string; readonly appliedCount: number } {
  const sortedAsc = [...candidates].sort((a, b) => a.offset - b.offset);
  const nonOverlapping: TextReplacement[] = [];
  let cursorEnd = -1;

  for (const item of sortedAsc) {
    if (item.offset >= cursorEnd) {
      nonOverlapping.push(item);
      cursorEnd = item.offset + item.length;
    }
  }

  let updated = original;
  let appliedCount = 0;
  for (let i = nonOverlapping.length - 1; i >= 0; i -= 1) {
    const rep = nonOverlapping[i];
    if (!rep) {
      continue;
    }
    const existing = updated.slice(rep.offset, rep.offset + rep.length);
    if (existing !== rep.value) {
      updated = `${updated.slice(0, rep.offset)}${rep.value}${updated.slice(rep.offset + rep.length)}`;
      appliedCount += 1;
    }
  }

  return { correctedText: updated, appliedCount };
}

function mapLanguageToolHttpError(res: HttpJsonResponse): RevisionError {
  if (res.status === 429) {
    return createRevisionError('RATE_LIMITED', true, res.retryAfterMs);
  }
  if (res.status >= 500 && res.status <= 599) {
    return createRevisionError('PROVIDER_UNAVAILABLE', true);
  }
  return createRevisionError('PROVIDER_UNAVAILABLE', false);
}

export class LanguageToolProvider implements AIProvider {
  public readonly id = 'languagetool' as const;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly sleepImpl: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined;
  private readonly timeoutMs: number | undefined;
  private readonly maxRetries: number | undefined;

  constructor(options: LanguageToolProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl;
    this.sleepImpl = options.sleepImpl;
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries;
  }

  private buildHttpOptions(
    requestId: string,
    signal: AbortSignal,
    overrideMaxRetries?: number
  ): {
    readonly requestId: string;
    readonly providerId: 'languagetool';
    readonly signal: AbortSignal;
    readonly fetchImpl?: FetchLike;
    readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
    readonly timeoutMs?: number;
    readonly maxRetries?: number;
  } {
    const retries = overrideMaxRetries ?? this.maxRetries;
    return {
      requestId,
      providerId: this.id,
      signal,
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}),
      ...(this.timeoutMs !== undefined ? { timeoutMs: this.timeoutMs } : {}),
      ...(retries !== undefined ? { maxRetries: retries } : {}),
    };
  }

  public async revise(
    input: RevisionInput,
    signal: AbortSignal
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const formBody = new URLSearchParams({
      text: input.text,
      language: input.language,
    });

    const httpResult = await fetchWithTimeoutAndRetry(
      LANGUAGETOOL_CHECK_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: formBody.toString(),
      },
      this.buildHttpOptions(input.requestId, signal)
    );

    if (!httpResult.ok) {
      return httpResult;
    }

    if (httpResult.value.status < 200 || httpResult.value.status >= 300) {
      return err(mapLanguageToolHttpError(httpResult.value));
    }

    const parsedMatches = parseLanguageToolMatches(httpResult.value.bodyText, input.text.length);
    if (!parsedMatches.ok) {
      return parsedMatches;
    }

    const { correctedText, appliedCount } = applyNonOverlappingReplacements(
      input.text,
      parsedMatches.value
    );

    const validated = validateModelOutput(input.text, correctedText);
    if (!validated.ok) {
      return validated;
    }

    return ok({
      correctedText: validated.value,
      providerId: this.id,
      correctionCount: appliedCount,
    });
  }

  public async testConnection(signal: AbortSignal): Promise<Result<void, RevisionError>> {
    const httpResult = await fetchWithTimeoutAndRetry(
      LANGUAGETOOL_LANGUAGES_URL,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      this.buildHttpOptions(`test_${crypto.randomUUID().slice(0, 8)}`, signal, 0)
    );

    if (!httpResult.ok) {
      return httpResult;
    }
    if (httpResult.value.status >= 200 && httpResult.value.status < 300) {
      return ok(undefined);
    }
    return err(mapLanguageToolHttpError(httpResult.value));
  }
}
