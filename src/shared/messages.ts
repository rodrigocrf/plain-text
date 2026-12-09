import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import {
  MAX_REQUEST_ID_LENGTH,
  MAX_TEXT_LENGTH_CHARS,
  PROTOCOL_VERSION,
  SUPPORTED_LANGUAGE,
  type ProviderId,
  type SupportedLanguage,
} from '@/shared/constants';
import { isPlainRecord, isProviderId, type PublicConfig } from '@/shared/storage-schema';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface ReviseTextRequest {
  readonly type: 'REVISE_TEXT';
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly text: string;
  readonly language: SupportedLanguage;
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

export interface MarkOnboardingSeenRequest {
  readonly type: 'MARK_ONBOARDING_SEEN';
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
  ReviseTextRequest | GetPublicConfigRequest | OpenOptionsRequest | MarkOnboardingSeenRequest;

export type OptionsRuntimeRequest = TestProviderConnectionRequest;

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

function parseReviseTextPayload(
  requestId: string,
  record: Record<string, unknown>
): Result<ReviseTextRequest, RevisionError> {
  const text = record['text'];
  const language = record['language'];
  if (typeof text !== 'string' || language !== SUPPORTED_LANGUAGE) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  if (text.trim().length === 0) {
    return err(createRevisionError('INVALID_PAYLOAD', false));
  }
  if (text.length > MAX_TEXT_LENGTH_CHARS) {
    return err(createRevisionError('TEXT_TOO_LONG', false));
  }
  return ok({
    type: 'REVISE_TEXT',
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    text,
    language,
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
    return parseReviseTextPayload(requestId, record);
  }
  if (type === 'GET_PUBLIC_CONFIG' || type === 'OPEN_OPTIONS' || type === 'MARK_ONBOARDING_SEEN') {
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
