export type Result<T, E> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

export type RevisionErrorCode =
  | 'CONSENT_REQUIRED'
  | 'API_KEY_MISSING'
  | 'API_KEY_INVALID'
  | 'MODEL_UNAVAILABLE'
  | 'PROVIDER_DISABLED'
  | 'SENSITIVE_FIELD_BLOCKED'
  | 'SENSITIVE_CONTENT_DETECTED'
  | 'TEXT_TOO_LONG'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'PROVIDER_UNAVAILABLE'
  | 'INVALID_MODEL_OUTPUT'
  | 'CONCURRENT_EDIT_CONFLICT'
  | 'APPLY_FAILED'
  | 'INVALID_PAYLOAD';

export interface RevisionError {
  readonly code: RevisionErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
}

export function createRevisionError(
  code: RevisionErrorCode,
  retryable: boolean,
  retryAfterMs?: number
): RevisionError {
  if (retryAfterMs !== undefined) {
    return { code, retryable, retryAfterMs };
  }
  return { code, retryable };
}
