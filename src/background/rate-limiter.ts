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

function getSessionStorageOnChanged(): typeof chrome.storage.onChanged | null {
  const maybeChrome: unknown = Reflect.get(globalThis, 'chrome');
  if (typeof maybeChrome !== 'object' || maybeChrome === null) {
    return null;
  }
  const maybeStorage: unknown = Reflect.get(maybeChrome, 'storage');
  if (typeof maybeStorage !== 'object' || maybeStorage === null) {
    return null;
  }
  const maybeChanged: unknown = Reflect.get(maybeStorage, 'onChanged');
  if (
    typeof maybeChanged !== 'object' ||
    maybeChanged === null ||
    typeof Reflect.get(maybeChanged, 'addListener') !== 'function'
  ) {
    return null;
  }
  return chrome.storage.onChanged;
}

export class ChromeSessionRateLimitStore implements RateLimitStore {
  private cachedTimestamps: readonly number[] | null = null;

  constructor() {
    getSessionStorageOnChanged()?.addListener(this.handleStorageChanged);
  }

  private readonly handleStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ): void => {
    if (areaName === 'session' && STORAGE_KEYS.rateLimitTimestamps in changes) {
      this.cachedTimestamps = null;
    }
  };

  public dispose(): void {
    getSessionStorageOnChanged()?.removeListener(this.handleStorageChanged);
  }

  public async readTimestamps(): Promise<readonly number[]> {
    if (this.cachedTimestamps !== null) {
      return this.cachedTimestamps;
    }
    const record = await chrome.storage.session.get(STORAGE_KEYS.rateLimitTimestamps);
    const parsed = parseTimestamps(record[STORAGE_KEYS.rateLimitTimestamps]);
    this.cachedTimestamps = parsed;
    return parsed;
  }

  public async writeTimestamps(timestamps: readonly number[]): Promise<void> {
    const snapshot = [...timestamps];
    this.cachedTimestamps = snapshot;
    await chrome.storage.session.set({
      [STORAGE_KEYS.rateLimitTimestamps]: snapshot,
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

  public async warmup(): Promise<void> {
    await this.store.readTimestamps();
  }

  public async tryConsume(options?: { readonly maxRequests?: number }): Promise<RateLimitDecision> {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const stored = await this.store.readTimestamps();
    const recent = stored.filter((ts) => ts > cutoff && ts <= now).sort((a, b) => a - b);
    const effectiveMax = Math.max(
      1,
      Math.min(this.maxRequests, options?.maxRequests ?? this.maxRequests)
    );

    if (recent.length >= effectiveMax) {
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
