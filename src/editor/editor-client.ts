import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
  type RevisionErrorCode,
} from '@/core/errors/app-error';
import {
  MAX_ISSUE_DESCRIPTION_CHARS,
  MAX_ISSUE_SUGGESTION_CHARS,
  MAX_TEXT_LENGTH_CHARS,
  PROTOCOL_VERSION,
  SUPPORTED_LANGUAGE,
  type ProviderId,
  type ThemeMode,
} from '@/shared/constants';
import type {
  ExtensionPageRuntimeRequest,
  PreviewRevisionSource,
  PreviewSkipReason,
  SpellcheckWordSpan,
} from '@/shared/messages';
import { parseCustomShortcutBinding } from '@/shared/shortcut';
import {
  DEFAULT_EXTENSION_SETTINGS,
  isColorVisionProfile,
  isCorrectionShortcutId,
  isPlainRecord,
  isProviderId,
  isThemeMode,
  parseExtensionSettings,
  STORAGE_KEYS,
  type PublicConfig,
} from '@/shared/storage-schema';

export interface EditorRevisionSuccess {
  readonly correctedText: string;
  readonly correctionCount: number;
  readonly providerId: ProviderId;
}

export interface EditorAiPreviewResult {
  readonly source: PreviewRevisionSource;
  readonly issues: readonly SpellcheckWordSpan[];
  readonly correctedText?: string;
  readonly skipReason?: PreviewSkipReason;
  readonly retryAfterMs?: number;
}

export interface EditorClient {
  getPublicConfig(): Promise<PublicConfig | null>;
  spellcheck(text: string): Promise<readonly SpellcheckWordSpan[]>;
  previewRevision(text: string): Promise<EditorAiPreviewResult>;
  reviseText(text: string): Promise<Result<EditorRevisionSuccess, RevisionError>>;
  warmup(): Promise<boolean>;
  openOptions(): Promise<boolean>;
  consumeDraft(token: string): Promise<string | null>;
  saveThemeMode?(mode: ThemeMode): Promise<void>;
}

const KNOWN_ERROR_CODES = new Set<string>([
  'CONSENT_REQUIRED',
  'API_KEY_MISSING',
  'API_KEY_INVALID',
  'MODEL_UNAVAILABLE',
  'PROVIDER_DISABLED',
  'SENSITIVE_FIELD_BLOCKED',
  'SENSITIVE_CONTENT_DETECTED',
  'TEXT_TOO_LONG',
  'RATE_LIMITED',
  'TIMEOUT',
  'NETWORK_ERROR',
  'PROVIDER_UNAVAILABLE',
  'INVALID_MODEL_OUTPUT',
  'CONCURRENT_EDIT_CONFLICT',
  'APPLY_FAILED',
  'INVALID_PAYLOAD',
]);

function isRevisionErrorCode(value: unknown): value is RevisionErrorCode {
  return typeof value === 'string' && KNOWN_ERROR_CODES.has(value);
}

function parseRevisionError(raw: unknown): RevisionError {
  if (!isPlainRecord(raw) || !isRevisionErrorCode(raw['code'])) {
    return createRevisionError('PROVIDER_UNAVAILABLE', true);
  }
  const retryable = typeof raw['retryable'] === 'boolean' ? raw['retryable'] : false;
  const retryAfterMs =
    typeof raw['retryAfterMs'] === 'number' && Number.isFinite(raw['retryAfterMs'])
      ? raw['retryAfterMs']
      : undefined;
  return createRevisionError(raw['code'], retryable, retryAfterMs);
}

function parseBoundedString(
  raw: unknown,
  maxLen: number,
  requireNonEmpty: boolean
): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const value = requireNonEmpty ? raw.trim() : raw;
  if (requireNonEmpty && value.length === 0) {
    return undefined;
  }
  return value.slice(0, maxLen);
}

function parseSpellcheckSpan(item: unknown): SpellcheckWordSpan | null {
  if (!isPlainRecord(item)) {
    return null;
  }
  const start = item['start'];
  const end = item['end'];
  if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end <= start) {
    return null;
  }
  const description = parseBoundedString(item['description'], MAX_ISSUE_DESCRIPTION_CHARS, true);
  const suggestion = parseBoundedString(item['suggestion'], MAX_ISSUE_SUGGESTION_CHARS, false);
  return {
    start,
    end,
    ...(description !== undefined ? { description } : {}),
    ...(suggestion !== undefined ? { suggestion } : {}),
  };
}

function parseSpellcheckSpans(raw: unknown): readonly SpellcheckWordSpan[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const spans: SpellcheckWordSpan[] = [];
  for (const item of raw) {
    const parsed = parseSpellcheckSpan(item);
    if (parsed) {
      spans.push(parsed);
    }
  }
  return spans;
}

function parseEditorUiPreferences(cfg: Record<string, unknown>) {
  return {
    realtimeSpellcheckEnabled:
      typeof cfg['realtimeSpellcheckEnabled'] === 'boolean'
        ? cfg['realtimeSpellcheckEnabled']
        : DEFAULT_EXTENSION_SETTINGS.realtimeSpellcheckEnabled,
    realtimeAiPreviewEnabled:
      typeof cfg['realtimeAiPreviewEnabled'] === 'boolean'
        ? cfg['realtimeAiPreviewEnabled']
        : DEFAULT_EXTENSION_SETTINGS.realtimeAiPreviewEnabled,
    colorVisionProfile: isColorVisionProfile(cfg['colorVisionProfile'])
      ? cfg['colorVisionProfile']
      : DEFAULT_EXTENSION_SETTINGS.colorVisionProfile,
    correctionShortcut: isCorrectionShortcutId(cfg['correctionShortcut'])
      ? cfg['correctionShortcut']
      : DEFAULT_EXTENSION_SETTINGS.correctionShortcut,
    customCorrectionShortcut: parseCustomShortcutBinding(cfg['customCorrectionShortcut']),
    themeMode: isThemeMode(cfg['themeMode'])
      ? cfg['themeMode']
      : DEFAULT_EXTENSION_SETTINGS.themeMode,
  };
}

function parsePublicConfigResponse(raw: unknown): PublicConfig | null {
  if (!isPlainRecord(raw) || raw['ok'] !== true || !isPlainRecord(raw['config'])) {
    return null;
  }
  const cfg = raw['config'];
  if (
    !isProviderId(cfg['activeProvider']) ||
    typeof cfg['hasConsentForActiveProvider'] !== 'boolean'
  ) {
    return null;
  }
  return {
    activeProvider: cfg['activeProvider'],
    hasConsentForActiveProvider: cfg['hasConsentForActiveProvider'],
    isDomainDisabled: false,
    hasSeenOnboardingTooltip: true,
    ...parseEditorUiPreferences(cfg),
  };
}

function parseSkipReasonValue(raw: unknown): PreviewSkipReason | undefined {
  if (raw === 'rate_limited' || raw === 'transient_error' || raw === 'unavailable') {
    return raw;
  }
  return undefined;
}

function parseOptionalFiniteNumber(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

function parsePreviewResponse(raw: unknown): EditorAiPreviewResult {
  if (!isPlainRecord(raw) || raw['ok'] !== true) {
    return { source: 'skipped', issues: [] };
  }
  if (raw['source'] === 'ai') {
    const corrected = raw['correctedText'];
    const validCorrected =
      typeof corrected === 'string' && corrected.length <= MAX_TEXT_LENGTH_CHARS * 2
        ? corrected
        : undefined;
    return {
      source: 'ai',
      issues: parseSpellcheckSpans(raw['issues']),
      ...(validCorrected !== undefined ? { correctedText: validCorrected } : {}),
    };
  }
  const skipReason = parseSkipReasonValue(raw['skipReason']);
  const retryAfterMs = parseOptionalFiniteNumber(raw['retryAfterMs']);
  return {
    source: 'skipped',
    issues: [],
    ...(skipReason !== undefined ? { skipReason } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

async function sendExtensionMessage(request: ExtensionPageRuntimeRequest): Promise<unknown> {
  return chrome.runtime.sendMessage(request);
}

function parseReviseTextResponse(raw: unknown): Result<EditorRevisionSuccess, RevisionError> {
  if (!isPlainRecord(raw)) {
    return err(createRevisionError('PROVIDER_UNAVAILABLE', true));
  }
  if (raw['ok'] === true) {
    const correctedText = raw['correctedText'];
    const correctionCount = raw['correctionCount'];
    const providerId = raw['providerId'];
    if (
      typeof correctedText === 'string' &&
      typeof correctionCount === 'number' &&
      isProviderId(providerId)
    ) {
      return ok({ correctedText, correctionCount, providerId });
    }
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }
  return err(parseRevisionError(raw['error']));
}

async function sendSimpleExtensionAck(type: 'WARMUP' | 'OPEN_OPTIONS'): Promise<boolean> {
  try {
    const raw = await sendExtensionMessage({
      type,
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
    });
    return isPlainRecord(raw) && raw['ok'] === true;
  } catch {
    return false;
  }
}

async function requestChromePublicConfig(): Promise<PublicConfig | null> {
  try {
    const raw = await sendExtensionMessage({
      type: 'GET_PUBLIC_CONFIG',
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
    });
    return parsePublicConfigResponse(raw);
  } catch {
    return null;
  }
}

async function requestChromeSpellcheck(text: string): Promise<readonly SpellcheckWordSpan[]> {
  try {
    const raw = await sendExtensionMessage({
      type: 'SPELLCHECK_TEXT',
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
      text,
      language: SUPPORTED_LANGUAGE,
    });
    return isPlainRecord(raw) && raw['ok'] === true ? parseSpellcheckSpans(raw['issues']) : [];
  } catch {
    return [];
  }
}

async function requestChromePreview(text: string): Promise<EditorAiPreviewResult> {
  try {
    const raw = await sendExtensionMessage({
      type: 'PREVIEW_REVISION',
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
      text,
      language: SUPPORTED_LANGUAGE,
    });
    return parsePreviewResponse(raw);
  } catch {
    return { source: 'skipped', issues: [] };
  }
}

async function requestChromeRevision(
  text: string
): Promise<Result<EditorRevisionSuccess, RevisionError>> {
  try {
    const raw = await sendExtensionMessage({
      type: 'REVISE_TEXT',
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
      text,
      language: SUPPORTED_LANGUAGE,
    });
    return parseReviseTextResponse(raw);
  } catch {
    return err(createRevisionError('NETWORK_ERROR', true));
  }
}

async function requestChromeConsumeDraft(token: string): Promise<string | null> {
  try {
    const raw = await sendExtensionMessage({
      type: 'CONSUME_EDITOR_DRAFT',
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
      token,
    });
    return isPlainRecord(raw) && raw['ok'] === true && typeof raw['text'] === 'string'
      ? raw['text']
      : null;
  } catch {
    return null;
  }
}

async function saveChromeThemeMode(mode: ThemeMode): Promise<void> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.settings);
    const current = parseExtensionSettings(stored[STORAGE_KEYS.settings]);
    const next = parseExtensionSettings({ ...current, themeMode: mode });
    await chrome.storage.local.set({ [STORAGE_KEYS.settings]: next });
  } catch {
    // Falha não crítica de persistência do tema
  }
}

export function createChromeEditorClient(): EditorClient {
  return {
    getPublicConfig: requestChromePublicConfig,
    spellcheck: requestChromeSpellcheck,
    previewRevision: requestChromePreview,
    reviseText: requestChromeRevision,
    warmup: () => sendSimpleExtensionAck('WARMUP'),
    openOptions: () => sendSimpleExtensionAck('OPEN_OPTIONS'),
    consumeDraft: requestChromeConsumeDraft,
    saveThemeMode: saveChromeThemeMode,
  };
}
