import type { ProviderId } from '@/shared/constants';

export type LogLevel = 'info' | 'warn' | 'error';

export interface SafeLogPayload {
  readonly event: string;
  readonly requestId?: string;
  readonly providerId?: ProviderId;
  readonly statusCode?: number;
  readonly latencyMs?: number;
  readonly errorCode?: string;
}

const LOG_PREFIX = '[plain-text]';

function sanitizePayload(payload: SafeLogPayload): Record<string, string | number> {
  const sanitized: Record<string, string | number> = {
    event: payload.event,
  };

  if (payload.requestId !== undefined) {
    sanitized['requestId'] = payload.requestId;
  }
  if (payload.providerId !== undefined) {
    sanitized['providerId'] = payload.providerId;
  }
  if (payload.statusCode !== undefined) {
    sanitized['statusCode'] = payload.statusCode;
  }
  if (payload.latencyMs !== undefined) {
    sanitized['latencyMs'] = payload.latencyMs;
  }
  if (payload.errorCode !== undefined) {
    sanitized['errorCode'] = payload.errorCode;
  }

  return sanitized;
}

export function logSafe(level: LogLevel, payload: SafeLogPayload): void {
  const entry = sanitizePayload(payload);
  if (level === 'error') {
    console.error(LOG_PREFIX, entry);
    return;
  }
  if (level === 'warn') {
    console.warn(LOG_PREFIX, entry);
    return;
  }
  console.info(LOG_PREFIX, entry);
}
