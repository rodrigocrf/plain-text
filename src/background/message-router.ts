import { createRevisionError } from '@/core/errors/app-error';
import { isSupportedPageOrigin } from '@/core/security/sensitive-field';
import type { RevisionService } from '@/background/revision-service';
import type { SpellcheckService } from '@/background/spellcheck-service';
import type { StorageService } from '@/background/storage-service';
import { logSafe } from '@/shared/logger';
import {
  parseContentRuntimeRequest,
  parseOptionsRuntimeRequest,
  type AckResponse,
  type ContentRuntimeRequest,
  type PreviewRevisionResponse,
  type PublicConfigResponse,
  type ReviseTextResponse,
  type SpellcheckTextResponse,
} from '@/shared/messages';
import { hasActiveConsent, isHostnameDisabled } from '@/shared/storage-schema';

export type RouterResponse =
  | ReviseTextResponse
  | PreviewRevisionResponse
  | SpellcheckTextResponse
  | PublicConfigResponse
  | AckResponse;

export interface MessageSenderInfo {
  readonly id?: string | undefined;
  readonly url?: string | undefined;
  readonly origin?: string | undefined;
  readonly tab?: { readonly id?: number | undefined } | undefined;
}

export interface MessageRouterDeps {
  readonly runtimeId: string;
  readonly allowLocalhostHttp: boolean;
  readonly storage: StorageService;
  readonly revisionService: RevisionService;
  readonly spellcheckService?: SpellcheckService;
  readonly openOptionsPage: () => Promise<void>;
}

function parseSenderUrl(rawUrl: string | undefined): URL | null {
  if (!rawUrl) {
    return null;
  }
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

function resolveTrustedSenderUrl(sender: MessageSenderInfo): URL | null {
  const parsedUrl = parseSenderUrl(sender.url);
  if (!parsedUrl) {
    return null;
  }
  // Subframes same-origin de editores em iframe (ex.: TinyMCE/CKEditor 4 com about:blank/about:srcdoc)
  // herdam a origem confiável preenchida pelo navegador em sender.origin.
  if (parsedUrl.protocol === 'about:' && sender.origin && sender.origin !== 'null') {
    return parseSenderUrl(sender.origin);
  }
  return parsedUrl;
}

export function isTrustedContentSender(
  sender: MessageSenderInfo,
  runtimeId: string,
  allowLocalhostHttp: boolean
): boolean {
  if (sender.id !== runtimeId) {
    return false;
  }
  if (typeof sender.tab?.id !== 'number') {
    return false;
  }
  const parsed = resolveTrustedSenderUrl(sender);
  if (!parsed) {
    return false;
  }
  return isSupportedPageOrigin(parsed.protocol, parsed.hostname, allowLocalhostHttp);
}

export function isTrustedExtensionPageSender(
  sender: MessageSenderInfo,
  runtimeId: string
): boolean {
  if (sender.id !== runtimeId) {
    return false;
  }
  const expectedPrefix = `chrome-extension://${runtimeId}/`;
  return (sender.url ?? '').startsWith(expectedPrefix);
}

async function handleExtensionPageMessage(
  rawMsg: unknown,
  deps: MessageRouterDeps
): Promise<AckResponse> {
  const parsed = parseOptionsRuntimeRequest(rawMsg);
  if (!parsed.ok) {
    return { ok: false, requestId: 'unknown', error: parsed.error };
  }

  try {
    const result = await deps.revisionService.testProviderConnection(parsed.value.providerId);
    if (!result.ok) {
      return { ok: false, requestId: parsed.value.requestId, error: result.error };
    }
    return {
      ok: true,
      requestId: parsed.value.requestId,
      ...(result.value.modelId ? { modelId: result.value.modelId } : {}),
    };
  } catch {
    logSafe('error', { event: 'options_message_unhandled_error' });
    return {
      ok: false,
      requestId: parsed.value.requestId,
      error: createRevisionError('PROVIDER_UNAVAILABLE', true),
    };
  }
}

async function handleGetPublicConfig(
  requestId: string,
  senderHostname: string,
  deps: MessageRouterDeps
): Promise<PublicConfigResponse> {
  const [settings, hasSeenOnboardingTooltip] = await Promise.all([
    deps.storage.getSettings(),
    deps.storage.hasSeenOnboardingTooltip(),
  ]);
  return {
    ok: true,
    requestId,
    config: {
      activeProvider: settings.activeProvider,
      hasConsentForActiveProvider: hasActiveConsent(settings, settings.activeProvider),
      isDomainDisabled: isHostnameDisabled(senderHostname, settings.disabledDomains),
      hasSeenOnboardingTooltip,
      realtimeSpellcheckEnabled: settings.realtimeSpellcheckEnabled,
      realtimeAiPreviewEnabled: settings.realtimeAiPreviewEnabled,
      colorVisionProfile: settings.colorVisionProfile,
      correctionShortcut: settings.correctionShortcut,
      customCorrectionShortcut: settings.customCorrectionShortcut,
    },
  };
}

async function handleReviseText(
  req: Extract<ContentRuntimeRequest, { readonly type: 'REVISE_TEXT' }>,
  senderHostname: string,
  deps: MessageRouterDeps
): Promise<ReviseTextResponse> {
  const revision = await deps.revisionService.reviseText({
    requestId: req.requestId,
    text: req.text,
    language: req.language,
    senderHostname,
  });

  if (!revision.ok) {
    return { ok: false, requestId: req.requestId, error: revision.error };
  }

  return {
    ok: true,
    requestId: req.requestId,
    correctedText: revision.value.correctedText,
    correctionCount: revision.value.correctionCount,
    providerId: revision.value.providerId,
  };
}

async function handlePreviewRevision(
  req: Extract<ContentRuntimeRequest, { readonly type: 'PREVIEW_REVISION' }>,
  senderHostname: string,
  senderTabId: number | undefined,
  deps: MessageRouterDeps
): Promise<PreviewRevisionResponse> {
  const outcome = await deps.revisionService.previewRevision({
    requestId: req.requestId,
    text: req.text,
    language: req.language,
    senderHostname,
    ...(senderTabId !== undefined ? { senderTabId } : {}),
  });

  return {
    ok: true,
    requestId: req.requestId,
    issues: outcome.issues,
    source: outcome.source,
    ...(outcome.correctedText !== undefined ? { correctedText: outcome.correctedText } : {}),
    ...(outcome.skipReason !== undefined ? { skipReason: outcome.skipReason } : {}),
    ...(outcome.retryAfterMs !== undefined ? { retryAfterMs: outcome.retryAfterMs } : {}),
  };
}

async function handleSpellcheckText(
  req: Extract<ContentRuntimeRequest, { readonly type: 'SPELLCHECK_TEXT' }>,
  senderHostname: string,
  deps: MessageRouterDeps
): Promise<SpellcheckTextResponse> {
  const issues = deps.spellcheckService
    ? await deps.spellcheckService.spellcheckText({ text: req.text, senderHostname })
    : [];
  return { ok: true, requestId: req.requestId, issues };
}

async function handleContentMessage(
  rawMsg: unknown,
  senderHostname: string,
  senderTabId: number | undefined,
  deps: MessageRouterDeps
): Promise<RouterResponse> {
  const parsed = parseContentRuntimeRequest(rawMsg);
  if (!parsed.ok) {
    return { ok: false, requestId: 'unknown', error: parsed.error };
  }

  const req = parsed.value;
  if (req.type === 'WARMUP') {
    await deps.revisionService.warmup();
    return { ok: true, requestId: req.requestId };
  }
  if (req.type === 'OPEN_OPTIONS') {
    await deps.openOptionsPage();
    return { ok: true, requestId: req.requestId };
  }
  if (req.type === 'MARK_ONBOARDING_SEEN') {
    await deps.storage.markOnboardingTooltipSeen();
    return { ok: true, requestId: req.requestId };
  }
  if (req.type === 'GET_PUBLIC_CONFIG') {
    return handleGetPublicConfig(req.requestId, senderHostname, deps);
  }
  if (req.type === 'SPELLCHECK_TEXT') {
    return handleSpellcheckText(req, senderHostname, deps);
  }
  if (req.type === 'PREVIEW_REVISION') {
    return handlePreviewRevision(req, senderHostname, senderTabId, deps);
  }

  return handleReviseText(req, senderHostname, deps);
}

export async function routeRuntimeMessage(
  rawMsg: unknown,
  sender: MessageSenderInfo,
  deps: MessageRouterDeps
): Promise<RouterResponse | null> {
  if (isTrustedExtensionPageSender(sender, deps.runtimeId)) {
    return handleExtensionPageMessage(rawMsg, deps);
  }

  if (!isTrustedContentSender(sender, deps.runtimeId, deps.allowLocalhostHttp)) {
    logSafe('warn', { event: 'untrusted_sender_rejected' });
    return null;
  }

  const senderHostname = resolveTrustedSenderUrl(sender)?.hostname ?? '';
  try {
    return await handleContentMessage(rawMsg, senderHostname, sender.tab?.id, deps);
  } catch {
    logSafe('error', { event: 'message_router_unhandled_error' });
    return {
      ok: false,
      requestId: 'unknown',
      error: createRevisionError('PROVIDER_UNAVAILABLE', true),
    };
  }
}
