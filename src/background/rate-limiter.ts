import { RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS } from '@/shared/constants';
import { STORAGE_KEYS } from '@/shared/storage-schema';

export type RateLimitDecision =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterMs: number };

export interface RateLimitStore {
  readTimestamps(): Promise<readonly number[]>;
  writeTimestamps(timestamps: readonly number[]): Promise<void>;
}

const MIN_RETRY_AFTER_MS = 1_000;

function parseTimestamps(raw: unknown): number[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is number => typeof item === 'number' && Number.isFinite(item));
}

export class ChromeSessionRateLimitStore implements RateLimitStore {
  public async readTimestamps(): Promise<readonly number[]> {
    const record = await chrome.storage.session.get(STORAGE_KEYS.rateLimitTimestamps);
    return parseTimestamps(record[STORAGE_KEYS.rateLimitTimestamps]);
  }

  public async writeTimestamps(timestamps: readonly number[]): Promise<void> {
    await chrome.storage.session.set({
      [STORAGE_KEYS.rateLimitTimestamps]: [...timestamps],
    });
  }
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private timestamps: number[] = [];

  public readTimestamps(): Promise<readonly number[]> {
    return Promise.resolve([...this.timestamps]);
  }

  public writeTimestamps(timestamps: readonly number[]): Promise<void> {
    this.timestamps = [...timestamps];
    return Promise.resolve();
  }
}

export interface SlidingWindowRateLimiterOptions {
  readonly store: RateLimitStore;
  readonly maxRequests?: number;
  readonly windowMs?: number;
  readonly nowFn?: () => number;
}

export class SlidingWindowRateLimiter {
  private readonly store: RateLimitStore;
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly nowFn: () => number;

  constructor(options: SlidingWindowRateLimiterOptions) {
    this.store = options.store;
    this.maxRequests = options.maxRequests ?? RATE_LIMIT_MAX_REQUESTS;
    this.windowMs = options.windowMs ?? RATE_LIMIT_WINDOW_MS;
    this.nowFn = options.nowFn ?? Date.now;
  }

  public async tryConsume(): Promise<RateLimitDecision> {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const stored = await this.store.readTimestamps();
    const recent = stored.filter((ts) => ts > cutoff && ts <= now).sort((a, b) => a - b);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterMs = Math.max(MIN_RETRY_AFTER_MS, oldest + this.windowMs - now);
      await this.store.writeTimestamps(recent);
      return { allowed: false, retryAfterMs };
    }

    recent.push(now);
    await this.store.writeTimestamps(recent);
    return { allowed: true };
  }
}
