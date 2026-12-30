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
} from '@/shared/constants';
import type {
  ContentRuntimeRequest,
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
  type PublicConfig,
} from '@/shared/storage-schema';

export interface RevisionSuccessData {
  readonly correctedText: string;
  readonly correctionCount: number;
  readonly providerId: ProviderId;
}

export interface AiPreviewResult {
  readonly source: PreviewRevisionSource;
  readonly issues: readonly SpellcheckWordSpan[];
  readonly correctedText?: string;
  readonly skipReason?: PreviewSkipReason;
  readonly retryAfterMs?: number;
}

const VALID_PREVIEW_SKIP_REASONS = new Set<string>([
  'rate_limited',
  'transient_error',
  'unavailable',
]);

function parsePreviewSkipReason(value: unknown): PreviewSkipReason | undefined {
  if (typeof value !== 'string' || !VALID_PREVIEW_SKIP_REASONS.has(value)) {
    return undefined;
  }
  if (value === 'rate_limited' || value === 'transient_error' || value === 'unavailable') {
    return value;
  }
  return undefined;
}

function parseOptionalCorrectedText(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH_CHARS * 2) {
    return undefined;
  }
  return value;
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

function getRuntimeSendMessage(): ((msg: unknown) => Promise<unknown>) | null {
  const maybeChrome: unknown = Reflect.get(globalThis, 'chrome');
  if (typeof maybeChrome !== 'object' || maybeChrome === null) {
    return null;
  }
  const maybeRuntime: unknown = Reflect.get(maybeChrome, 'runtime');
  if (typeof maybeRuntime !== 'object' || maybeRuntime === null) {
    return null;
  }
  if (typeof Reflect.get(maybeRuntime, 'sendMessage') !== 'function') {
    return null;
  }
  return (msg: unknown) => chrome.runtime.sendMessage(msg);
}

function createRequestId(): string {
  return crypto.randomUUID();
}

async function sendRuntimeRequest(request: ContentRuntimeRequest): Promise<unknown> {
  const send = getRuntimeSendMessage();
  if (!send) {
    return null;
  }
  return send(request);
}

export async function requestOpenOptions(): Promise<boolean> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'OPEN_OPTIONS',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
    });
    return isPlainRecord(raw) && raw['ok'] === true;
  } catch {
    return false;
  }
}

export async function requestOpenEditor(initialText?: string): Promise<boolean> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'OPEN_EDITOR',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
      ...(initialText !== undefined && initialText.trim().length > 0 ? { initialText } : {}),
    });
    return isPlainRecord(raw) && raw['ok'] === true;
  } catch {
    return false;
  }
}

export async function requestMarkOnboardingSeen(): Promise<boolean> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'MARK_ONBOARDING_SEEN',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
    });
    return isPlainRecord(raw) && raw['ok'] === true;
  } catch {
    return false;
  }
}

export async function requestWarmup(): Promise<boolean> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'WARMUP',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
    });
    return isPlainRecord(raw) && raw['ok'] === true;
  } catch {
    return false;
  }
}

function readBooleanOrDefault(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function parseUiPreferences(cfg: Record<string, unknown>) {
  return {
    realtimeSpellcheckEnabled: readBooleanOrDefault(
      cfg['realtimeSpellcheckEnabled'],
      DEFAULT_EXTENSION_SETTINGS.realtimeSpellcheckEnabled
    ),
    realtimeAiPreviewEnabled: readBooleanOrDefault(
      cfg['realtimeAiPreviewEnabled'],
      DEFAULT_EXTENSION_SETTINGS.realtimeAiPreviewEnabled
    ),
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

function parsePublicConfig(raw: unknown): PublicConfig | null {
  if (!isPlainRecord(raw) || raw['ok'] !== true || !isPlainRecord(raw['config'])) {
    return null;
  }
  const cfg = raw['config'];
  if (
    !isProviderId(cfg['activeProvider']) ||
    typeof cfg['hasConsentForActiveProvider'] !== 'boolean' ||
    typeof cfg['isDomainDisabled'] !== 'boolean' ||
    typeof cfg['hasSeenOnboardingTooltip'] !== 'boolean'
  ) {
    return null;
  }

  return {
    activeProvider: cfg['activeProvider'],
    hasConsentForActiveProvider: cfg['hasConsentForActiveProvider'],
    isDomainDisabled: cfg['isDomainDisabled'],
    hasSeenOnboardingTooltip: cfg['hasSeenOnboardingTooltip'],
    ...parseUiPreferences(cfg),
  };
}

function parseOptionalDescription(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed.slice(0, MAX_ISSUE_DESCRIPTION_CHARS);
}

function parseOptionalSuggestion(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  return raw.slice(0, MAX_ISSUE_SUGGESTION_CHARS);
}

function parseSingleSpellcheckSpan(item: unknown): SpellcheckWordSpan | null {
  if (
    !isPlainRecord(item) ||
    typeof item['start'] !== 'number' ||
    typeof item['end'] !== 'number' ||
    item['start'] < 0 ||
    item['end'] <= item['start']
  ) {
    return null;
  }
  const description = parseOptionalDescription(item['description']);
  const suggestion = parseOptionalSuggestion(item['suggestion']);
  return {
    start: item['start'],
    end: item['end'],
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
    const parsed = parseSingleSpellcheckSpan(item);
    if (parsed) {
      spans.push(parsed);
    }
  }
  return spans;
}

export async function requestSpellcheck(text: string): Promise<readonly SpellcheckWordSpan[]> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'SPELLCHECK_TEXT',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
      text,
      language: SUPPORTED_LANGUAGE,
    });
    if (isPlainRecord(raw) && raw['ok'] === true) {
      return parseSpellcheckSpans(raw['issues']);
    }
    return [];
  } catch {
    return [];
  }
}

function parseAiPreviewResponse(raw: unknown): AiPreviewResult {
  if (!isPlainRecord(raw) || raw['ok'] !== true) {
    return { source: 'skipped', issues: [] };
  }
  const retryAfterMs =
    typeof raw['retryAfterMs'] === 'number' && Number.isFinite(raw['retryAfterMs'])
      ? raw['retryAfterMs']
      : undefined;
  if (raw['source'] === 'ai') {
    const correctedText = parseOptionalCorrectedText(raw['correctedText']);
    return {
      source: 'ai',
      issues: parseSpellcheckSpans(raw['issues']),
      ...(correctedText !== undefined ? { correctedText } : {}),
    };
  }
  const skipReason = parsePreviewSkipReason(raw['skipReason']);
  return {
    source: 'skipped',
    issues: [],
    ...(skipReason !== undefined ? { skipReason } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

export async function requestAiPreview(text: string): Promise<AiPreviewResult> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'PREVIEW_REVISION',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
      text,
      language: SUPPORTED_LANGUAGE,
    });
    return parseAiPreviewResponse(raw);
  } catch {
    return { source: 'skipped', issues: [] };
  }
}

export async function requestPublicConfig(): Promise<PublicConfig | null> {
  try {
    const raw = await sendRuntimeRequest({
      type: 'GET_PUBLIC_CONFIG',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
    });
    return parsePublicConfig(raw);
  } catch {
    return null;
  }
}

export async function requestTextRevision(
  text: string
): Promise<Result<RevisionSuccessData, RevisionError>> {
  let raw: unknown;
  try {
    raw = await sendRuntimeRequest({
      type: 'REVISE_TEXT',
      protocolVersion: PROTOCOL_VERSION,
      requestId: createRequestId(),
      text,
      language: SUPPORTED_LANGUAGE,
    });
  } catch {
    return err(createRevisionError('NETWORK_ERROR', true));
  }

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
