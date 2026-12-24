import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import {
  MAX_RETRY_ATTEMPTS,
  REQUEST_TIMEOUT_MS,
  RETRY_BASE_DELAY_MS,
  type ProviderId,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';

const MAX_RETRY_AFTER_MS = 10_000;
const MAX_REPORTED_RETRY_AFTER_MS = 120_000;
const JITTER_MAX_MS = 250;

export type FetchLike = typeof fetch;

export interface HttpRequestOptions {
  readonly requestId: string;
  readonly providerId: ProviderId;
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryOnRateLimit?: boolean;
  readonly baseDelayMs?: number;
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface HttpJsonResponse {
  readonly status: number;
  readonly bodyText: string;
  readonly retryAfterMs?: number;
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.ceil(seconds * 1_000), MAX_REPORTED_RETRY_AFTER_MS);
  }
  return undefined;
}

function isRetryableStatus(status: number, retryOnRateLimit: boolean): boolean {
  if (status === 429) {
    return retryOnRateLimit;
  }
  return status >= 500 && status <= 599;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function computeBackoffDelayMs(
  attempt: number,
  baseDelayMs: number,
  retryAfterMs?: number
): number {
  if (retryAfterMs !== undefined) {
    return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  }
  const exponential = baseDelayMs * 2 ** attempt;
  const jitter = Math.floor(Math.random() * JITTER_MAX_MS);
  return Math.min(exponential + jitter, MAX_RETRY_AFTER_MS);
}

async function executeSingleAttempt(
  url: string,
  init: RequestInit,
  fetchImpl: FetchLike,
  parentSignal: AbortSignal,
  timeoutMs: number
): Promise<Result<HttpJsonResponse, RevisionError>> {
  if (parentSignal.aborted) {
    return err(createRevisionError('TIMEOUT', true));
  }

  const controller = new AbortController();
  const onParentAbort = (): void => {
    controller.abort();
  };
  parentSignal.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const bodyText = await response.text();
    const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
    return ok({
      status: response.status,
      bodyText,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    });
  } catch (error) {
    const isAbort =
      controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
    return err(createRevisionError(isAbort ? 'TIMEOUT' : 'NETWORK_ERROR', true));
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', onParentAbort);
  }
}

function logAttemptOutcome(
  options: HttpRequestOptions,
  attemptResult: Result<HttpJsonResponse, RevisionError>,
  latencyMs: number
): void {
  if (!attemptResult.ok) {
    logSafe('warn', {
      event: 'provider_http_error',
      requestId: options.requestId,
      providerId: options.providerId,
      latencyMs,
      errorCode: attemptResult.error.code,
    });
    return;
  }
  logSafe('info', {
    event: 'provider_http_response',
    requestId: options.requestId,
    providerId: options.providerId,
    statusCode: attemptResult.value.status,
    latencyMs,
  });
}

async function waitRetryBackoff(
  sleepImpl: (ms: number, signal: AbortSignal) => Promise<void>,
  delayMs: number,
  signal: AbortSignal
): Promise<boolean> {
  try {
    await sleepImpl(delayMs, signal);
    return true;
  } catch {
    return false;
  }
}

function resolveRetryConfig(options: HttpRequestOptions): {
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly retryOnRateLimit: boolean;
  readonly baseDelayMs: number;
  readonly fetchImpl: FetchLike;
  readonly sleepImpl: (ms: number, signal: AbortSignal) => Promise<void>;
} {
  return {
    timeoutMs: options.timeoutMs ?? REQUEST_TIMEOUT_MS,
    maxRetries: options.maxRetries ?? MAX_RETRY_ATTEMPTS,
    retryOnRateLimit: options.retryOnRateLimit ?? true,
    baseDelayMs: options.baseDelayMs ?? RETRY_BASE_DELAY_MS,
    fetchImpl: options.fetchImpl ?? fetch,
    sleepImpl: options.sleepImpl ?? defaultSleep,
  };
}

export async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  options: HttpRequestOptions
): Promise<Result<HttpJsonResponse, RevisionError>> {
  const cfg = resolveRetryConfig(options);

  for (let attempt = 0; attempt <= cfg.maxRetries; attempt += 1) {
    const startedAt = Date.now();
    const attemptResult = await executeSingleAttempt(
      url,
      init,
      cfg.fetchImpl,
      options.signal,
      cfg.timeoutMs
    );
    logAttemptOutcome(options, attemptResult, Date.now() - startedAt);

    if (!attemptResult.ok) {
      return attemptResult;
    }

    const res = attemptResult.value;
    if (!isRetryableStatus(res.status, cfg.retryOnRateLimit) || attempt === cfg.maxRetries) {
      return attemptResult;
    }

    const delayMs = computeBackoffDelayMs(attempt, cfg.baseDelayMs, res.retryAfterMs);
    const waited = await waitRetryBackoff(cfg.sleepImpl, delayMs, options.signal);
    if (!waited) {
      return err(createRevisionError('TIMEOUT', true));
    }
  }

  return err(createRevisionError('PROVIDER_UNAVAILABLE', true));
}
