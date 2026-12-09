export const PROTOCOL_VERSION = 1 as const;

export const SUPPORTED_LANGUAGE = 'pt-BR' as const;

export const MAX_TEXT_LENGTH_CHARS = 10_000;
export const CHUNK_TARGET_CHARS = 2_000;
export const MAX_REQUEST_ID_LENGTH = 64;

export const REQUEST_TIMEOUT_MS = 12_000;
export const RETRY_BASE_DELAY_MS = 600;
export const MAX_RETRY_ATTEMPTS = 2;

export const RATE_LIMIT_MAX_REQUESTS = 15;
export const RATE_LIMIT_WINDOW_MS = 60_000;

export const DOUBLE_CLICK_DEBOUNCE_MS = 300;
export const UNDO_TOAST_DURATION_MS = 8_000;

export const LGPD_CONSENT_VERSION = '2026-12-09-v1';

export type ProviderId = 'gemini' | 'languagetool' | 'chrome-builtin';
export type SupportedLanguage = typeof SUPPORTED_LANGUAGE;
