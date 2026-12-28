import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import {
  MAX_EDITOR_HANDOFF_CHARS,
  MAX_REQUEST_ID_LENGTH,
  MAX_TEXT_LENGTH_CHARS,
  PROTOCOL_VERSION,
  SUPPORTED_LANGUAGE,
  type ProviderId,
  type SupportedLanguage,
} from '@/shared/constants';
import { isPlainRecord, isProviderId, type PublicConfig } from '@/shared/storage-schema';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const DRAFT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

export interface ReviseTextRequest {
  readonly type: 'REVISE_TEXT';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly text: string;
  readonly language: SupportedLanguage;
}

export interface SpellcheckTextRequest {
  readonly type: 'SPELLCHECK_TEXT';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly text: string;
  readonly language: SupportedLanguage;
}

export interface PreviewRevisionRequest {
  readonly type: 'PREVIEW_REVISION';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly text: string;
  readonly language: SupportedLanguage;
}

export interface SpellcheckWordSpan {
  readonly start: number;
  readonly end: number;
  readonly description?: string;
  readonly suggestion?: string;
}

export interface GetPublicConfigRequest {
  readonly type: 'GET_PUBLIC_CONFIG';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
}

export interface OpenOptionsRequest {
  readonly type: 'OPEN_OPTIONS';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
}

export interface OpenEditorRequest {
  readonly type: 'OPEN_EDITOR';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly initialText?: string;
}

export interface ConsumeEditorDraftRequest {
  readonly type: 'CONSUME_EDITOR_DRAFT';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly token: string;
}

export interface MarkOnboardingSeenRequest {
  readonly type: 'MARK_ONBOARDING_SEEN';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
}

export interface WarmupRequest {
  readonly type: 'WARMUP';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
}

export interface TestProviderConnectionRequest {
  readonly type: 'TEST_PROVIDER_CONNECTION';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly providerId: ProviderId;
}

export type ContentRuntimeRequest =
  | ReviseTextRequest
  | PreviewRevisionRequest
  | SpellcheckTextRequest
  | GetPublicConfigRequest
  | OpenOptionsRequest
  | OpenEditorRequest
  | MarkOnboardingSeenRequest
  | WarmupRequest;

export type OptionsRuntimeRequest = TestProviderConnectionRequest;

export type ExtensionPageRuntimeRequest =
  | TestProviderConnectionRequest
  | ReviseTextRequest
  | PreviewRevisionRequest
  | SpellcheckTextRequest
  | GetPublicConfigRequest
  | OpenOptionsRequest
  | OpenEditorRequest
  | WarmupRequest
  | ConsumeEditorDraftRequest;

export type EditorDraftResponse =
  | { readonly ok: true; readonly requestId: string; readonly text: string | null }
  | { readonly ok: false; readonly requestId: string; readonly error: RevisionError };

export type ReviseTextResponse =
  | {
      readonly ok: true;
      readonly requestId: string;
      readonly correctedText: string;
      readonly correctionCount: number;
      readonly providerId: ProviderId;
    }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly error: RevisionError;
    };

export type SpellcheckTextResponse =
  | {
      readonly ok: true;
      readonly requestId: string;
      readonly issues: readonly SpellcheckWordSpan[];
    }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly error: RevisionError;
    };

export type PreviewRevisionSource = 'ai' | 'skipped';
export type PreviewSkipReason = 'rate_limited' | 'transient_error' | 'unavailable';

export type PreviewRevisionResponse =
  | {
      readonly ok: true;
      readonly requestId: string;
      readonly issues: readonly SpellcheckWordSpan[];
      readonly source: PreviewRevisionSource;
      readonly correctedText?: string;
      readonly skipReason?: PreviewSkipReason;
      readonly retryAfterMs?: number;
    }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly error: RevisionError;
    };

export type PublicConfigResponse =
  | {
      readonly ok: true;
      readonly requestId: string;
      readonly config: PublicConfig;
    }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly error: RevisionError;
    };

export type AckResponse =
  | { readonly ok: true; readonly requestId: string; readonly modelId?: string }
  | { readonly ok: false; readonly requestId: string; readonly error: RevisionError };

const FORBIDDEN_CONTENT_KEYS = new Set(['apiKey', 'endpointUrl', 'systemPrompt', 'token']);

function parseBaseEnvelope(
  raw: unknown
): Result<
  { readonly type: string; readonly requestId: string; readonly record: Record<string, unknown> },
  RevisionError
> {
  if (!isPlainRecord(raw)) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  if (raw['protocolVersion'] !== PROTOCOL_VERSION) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  const type = raw['type'];
  const requestId = raw['requestId'];
  if (
    typeof type !== 'string' ||
    typeof requestId !== 'string' ||
    requestId.length === 0 ||
    requestId.length > MAX_REQUEST_ID_LENGTH ||
    !REQUEST_ID_PATTERN.test(requestId)
  ) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  return ok({ type, requestId, record: raw });
}

function hasForbiddenContentKeys(record: Record<string, unknown>): boolean {
  return Object.keys(record).some((key) => FORBIDDEN_CONTENT_KEYS.has(key));
}

function parseTextRequestPayload<T extends 'REVISE_TEXT' | 'PREVIEW_REVISION' | 'SPELLCHECK_TEXT'>(
  type: T,
  requestId: string,
  record: Record<string, unknown>,
  allowEmpty: boolean
): Result<
  {
    readonly type: T;
    readonly protocolVersion: typeof PROTOCOL_VERSION;
    readonly requestId: string;
    readonly text: string;
    readonly language: SupportedLanguage;
  },
  RevisionError
> {
  const text = record['text'];
  const language = record['language'];
  if (typeof text !== 'string' || language !== SUPPORTED_LANGUAGE) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  if (!allowEmpty && text.trim().length === 0) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  if (text.length > MAX_TEXT_LENGTH_CHARS) {
    return err(createRevisionError('TEXT_TOO_LONG', false));
  }
  return ok({
    type,
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    text,
    language,
  });
}

type SimpleContentRequestType =
  'GET_PUBLIC_CONFIG' | 'OPEN_OPTIONS' | 'MARK_ONBOARDING_SEEN' | 'WARMUP';

const SIMPLE_CONTENT_REQUEST_TYPES = new Set<string>([
  'GET_PUBLIC_CONFIG',
  'OPEN_OPTIONS',
  'MARK_ONBOARDING_SEEN',
  'WARMUP',
]);

function isSimpleContentRequestType(value: string): value is SimpleContentRequestType {
  return SIMPLE_CONTENT_REQUEST_TYPES.has(value);
}

function parseOpenEditorRequest(
  requestId: string,
  record: Record<string, unknown>
): Result<OpenEditorRequest, RevisionError> {
  const initialText = record['initialText'];
  if (initialText === undefined) {
    return ok({ type: 'OPEN_EDITOR', protocolVersion: PROTOCOL_VERSION, requestId });
  }
  if (typeof initialText !== 'string') {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  if (initialText.length > MAX_EDITOR_HANDOFF_CHARS) {
    return err(createRevisionError('TEXT_TOO_LONG', false));
  }
  return ok({
    type: 'OPEN_EDITOR',
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    initialText,
  });
}

function parseConsumeEditorDraftRequest(
  requestId: string,
  record: Record<string, unknown>
): Result<ConsumeEditorDraftRequest, RevisionError> {
  const token = record['token'];
  if (typeof token !== 'string' || !DRAFT_TOKEN_PATTERN.test(token)) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  return ok({
    type: 'CONSUME_EDITOR_DRAFT',
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    token,
  });
}

export function parseContentRuntimeRequest(
  raw: unknown
): Result<ContentRuntimeRequest, RevisionError> {
  const base = parseBaseEnvelope(raw);
  if (!base.ok) {
    return base;
  }

  const { type, requestId, record } = base.value;
  if (hasForbiddenContentKeys(record)) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }

  if (type === 'REVISE_TEXT') {
    return parseTextRequestPayload('REVISE_TEXT', requestId, record, false);
  }
  if (type === 'PREVIEW_REVISION') {
    return parseTextRequestPayload('PREVIEW_REVISION', requestId, record, false);
  }
  if (type === 'SPELLCHECK_TEXT') {
    return parseTextRequestPayload('SPELLCHECK_TEXT', requestId, record, true);
  }
  if (type === 'OPEN_EDITOR') {
    return parseOpenEditorRequest(requestId, record);
  }
  if (isSimpleContentRequestType(type)) {
    return ok({ type, protocolVersion: PROTOCOL_VERSION, requestId });
  }

  return err(createRevisionError('INVALID_PAYLOAD', false));
}

export function parseOptionsRuntimeRequest(
  raw: unknown
): Result<OptionsRuntimeRequest, RevisionError> {
  const base = parseBaseEnvelope(raw);
  if (!base.ok) {
    return base;
  }
  const { type, requestId, record } = base.value;
  if (type !== 'TEST_PROVIDER_CONNECTION' || !isProviderId(record['providerId'])) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  return ok({
    type: 'TEST_PROVIDER_CONNECTION',
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    providerId: record['providerId'],
  });
}

function parseSharedExtensionRequest(
  type: string,
  requestId: string,
  record: Record<string, unknown>
): Result<ExtensionPageRuntimeRequest, RevisionError> {
  if (type === 'REVISE_TEXT') {
    return parseTextRequestPayload('REVISE_TEXT', requestId, record, false);
  }
  if (type === 'PREVIEW_REVISION') {
    return parseTextRequestPayload('PREVIEW_REVISION', requestId, record, false);
  }
  if (type === 'SPELLCHECK_TEXT') {
    return parseTextRequestPayload('SPELLCHECK_TEXT', requestId, record, true);
  }
  if (type === 'OPEN_EDITOR') {
    return parseOpenEditorRequest(requestId, record);
  }
  if (type === 'GET_PUBLIC_CONFIG' || type === 'OPEN_OPTIONS' || type === 'WARMUP') {
    return ok({ type, protocolVersion: PROTOCOL_VERSION, requestId });
  }
  return err(createRevisionError('INVALID_PAYLOAD', false));
}

export function parseExtensionPageRuntimeRequest(
  raw: unknown
): Result<ExtensionPageRuntimeRequest, RevisionError> {
  const base = parseBaseEnvelope(raw);
  if (!base.ok) {
    return base;
  }

  const { type, requestId, record } = base.value;
  if (type === 'TEST_PROVIDER_CONNECTION') {
    return parseOptionsRuntimeRequest(raw);
  }
  if (type === 'CONSUME_EDITOR_DRAFT') {
    return parseConsumeEditorDraftRequest(requestId, record);
  }
  if (hasForbiddenContentKeys(record)) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  return parseSharedExtensionRequest(type, requestId, record);
}
