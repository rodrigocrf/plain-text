import { createRevisionError, type Result, type RevisionError } from '@/core/errors/app-error';
import { detectSensitiveContent } from '@/core/security/sensitive-content';
import { resolveIssueDisplayDiff } from '@/core/text/issue-display';
import {
  computeCorrectedSpansFromDiff,
  computeErrorSpansFromDiff,
} from '@/core/text/text-diff-hunks';
import {
  mapAnalysisSpansToRaw,
  normalizeComparableText,
  prepareTextForAnalysis,
} from '@/core/text/text-normalization';
import {
  CORRECTION_HIGHLIGHT_DURATION_MS,
  DEFAULT_CORRECTION_SHORTCUT,
  DEFAULT_THEME_MODE,
  DOUBLE_CLICK_DEBOUNCE_MS,
  HOVER_CARD_HIDE_DELAY_MS,
  MAX_EDITOR_HANDOFF_CHARS,
  MAX_TEXT_LENGTH_CHARS,
  MOUSE_SUPPRESSION_WINDOW_MS,
  PREVIEW_MAX_AUTO_RETRY_DELAY_MS,
  PREVIEW_TRANSIENT_BACKOFF_MS,
  REALTIME_AI_PREVIEW_DEBOUNCE_MS,
  REALTIME_AI_PREVIEW_FOCUS_DELAY_MS,
  REALTIME_AI_PREVIEW_MIN_CHARS,
  REALTIME_AI_PREVIEW_SENTENCE_END_DEBOUNCE_MS,
  REALTIME_SPELLCHECK_DEBOUNCE_MS,
  SHORTCUT_HINT_DURATION_MS,
  SUMMARY_CARD_KEEPALIVE_INTERVAL_MS,
  WARMUP_THROTTLE_MS,
  type ColorVisionProfile,
  type CorrectionShortcutId,
  type CustomShortcutBinding,
  type ThemeMode,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import type { PreviewSkipReason, SpellcheckWordSpan } from '@/shared/messages';
import {
  formatShortcutHint,
  isMouseShortcutActive,
  isTabShortcutActive,
  matchesCorrectionShortcut,
  matchesMouseCorrectionShortcut,
} from '@/shared/shortcut';
import { STORAGE_KEYS } from '@/shared/storage-schema';
import { applyThemeToElement, watchSystemThemeChange } from '@/shared/theme';
import {
  detectEligibleField,
  resolveDeepActiveElement,
  resolveEventTarget,
  type EditableFieldElement,
} from '@/content/field-detector';
import {
  captureFieldSnapshot,
  hasFieldChangedSinceSnapshot,
  isFormTextControl,
  readContentEditableText,
} from '@/content/field-snapshot';
import {
  requestAiPreview,
  requestMarkOnboardingSeen,
  requestOpenEditor,
  requestOpenOptions,
  requestPublicConfig,
  requestSpellcheck,
  requestTextRevision,
  requestWarmup,
  type AiPreviewResult,
  type RevisionSuccessData,
} from '@/content/revision-client';
import { applyFieldReplacement } from '@/content/text-applier';
import { UndoManager } from '@/content/undo-manager';
import {
  IssuePreviewCard,
  type IssueNoticeVariant,
  type IssuePreviewItem,
} from '@/content/ui/issue-preview-card';
import { ShadowHost } from '@/content/ui/shadow-host';
import { ShortcutHintBubble } from '@/content/ui/shortcut-hint-bubble';
import { StatusPopover } from '@/content/ui/status-popover';
import { OnboardingTooltip } from '@/content/ui/tooltip';
import {
  computeTriggerCoords,
  TriggerButton,
  type BadgeDisplayMode,
} from '@/content/ui/trigger-button';
import { attachUiEventShield } from '@/content/ui/ui-event-shield';
import { UnderlineOverlay } from '@/content/ui/underline-overlay';

const ONBOARDING_STORAGE_KEY = 'hasSeenOnboardingTooltip';
const SENTENCE_END_PATTERN = /[.!?…]\s*$/;
const MAX_AI_PREVIEW_AUTO_RETRIES_PER_VERSION = 2;
const MAX_FIELD_AI_CACHE_ENTRIES = 4;
const DEFAULT_ISSUE_DESCRIPTION =
  'Este trecho pode divergir das regras de ortografia, pontuação ou concordância do português.';
const FNV1A_OFFSET_A = 0x811c9dc5;
const FNV1A_OFFSET_B = 0x9e3779b1;
const FNV1A_PRIME = 0x01000193;

interface CachedFieldAiPreview {
  readonly textFingerprint: string;
  readonly issues: readonly SpellcheckWordSpan[];
  readonly correctedText?: string;
  readonly verifiedClean: boolean;
}

type CachedCorrectionResolver = (
  field: EditableFieldElement,
  analysisText: string
) => string | null;

function computeTextFingerprint(text: string): string {
  let hashA = FNV1A_OFFSET_A;
  let hashB = FNV1A_OFFSET_B;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    hashA = Math.imul(hashA ^ code, FNV1A_PRIME);
    hashB = Math.imul(hashB ^ (code + i), FNV1A_PRIME);
  }
  return `${String(text.length)}:${(hashA >>> 0).toString(16)}:${(hashB >>> 0).toString(16)}`;
}

function readNormalizedFieldText(field: EditableFieldElement): string {
  if (isFormTextControl(field)) {
    return normalizeComparableText(field.value);
  }
  return normalizeComparableText(readContentEditableText(field));
}

export interface OnboardingStorage {
  hasSeenTooltip(): Promise<boolean>;
  markTooltipSeen(): Promise<void>;
}

export interface RevisionOutcome {
  readonly ok: true;
  readonly correctionCount: number;
  readonly canUndo: boolean;
  readonly correctedSpans?: readonly SpellcheckWordSpan[];
  readonly appliedFullText?: string;
  readonly wasPartialSelection?: boolean;
}

export interface RevisionFailure {
  readonly ok: false;
  readonly error: RevisionError;
}

export type RevisionTriggerHandler = (
  field: EditableFieldElement
) => Promise<RevisionOutcome | RevisionFailure>;

export type TextRevisionFetcher = (
  text: string
) => Promise<Result<RevisionSuccessData, RevisionError>>;

export type SpellcheckFetcher = (text: string) => Promise<readonly SpellcheckWordSpan[]>;
export type AiPreviewFetcher = (text: string) => Promise<AiPreviewResult>;
export type WarmupRequester = () => Promise<boolean>;

export interface ContentScriptOptions {
  readonly doc?: Document;
  readonly win?: Window;
  readonly shadowMode?: ShadowRootMode;
  readonly allowLocalhostHttp?: boolean;
  readonly onboardingStorage?: OnboardingStorage;
  readonly revisionFetcher?: TextRevisionFetcher;
  readonly spellcheckFetcher?: SpellcheckFetcher;
  readonly aiPreviewFetcher?: AiPreviewFetcher;
  readonly warmupRequester?: WarmupRequester;
  readonly initialColorVisionProfile?: ColorVisionProfile;
  readonly initialCorrectionShortcut?: CorrectionShortcutId;
  readonly initialCustomCorrectionShortcut?: CustomShortcutBinding | null;
  readonly shortcutHintDurationMs?: number;
  readonly initialRealtimeSpellcheckEnabled?: boolean;
  readonly initialRealtimeAiPreviewEnabled?: boolean;
  readonly initialHasConsent?: boolean;
  readonly aiPreviewDebounceMs?: number;
  readonly aiPreviewSentenceEndDebounceMs?: number;
  readonly aiPreviewFocusDelayMs?: number;
  readonly highlightDurationMs?: number;
  readonly onRevisionRequested?: RevisionTriggerHandler;
  readonly onUndoRequested?: (field: EditableFieldElement) => void;
  readonly onOpenOptionsRequested?: () => void;
  readonly onOpenEditorRequested?: (initialText?: string) => void;
}

function getChromeLocalStorage(): chrome.storage.LocalStorageArea | null {
  const maybeChrome: unknown = Reflect.get(globalThis, 'chrome');
  if (typeof maybeChrome !== 'object' || maybeChrome === null) {
    return null;
  }
  const maybeStorage: unknown = Reflect.get(maybeChrome, 'storage');
  if (typeof maybeStorage !== 'object' || maybeStorage === null) {
    return null;
  }
  const maybeLocal: unknown = Reflect.get(maybeStorage, 'local');
  if (
    typeof maybeLocal !== 'object' ||
    maybeLocal === null ||
    typeof Reflect.get(maybeLocal, 'get') !== 'function' ||
    typeof Reflect.get(maybeLocal, 'set') !== 'function'
  ) {
    return null;
  }
  return chrome.storage.local;
}

function getChromeStorageOnChanged(): typeof chrome.storage.onChanged | null {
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

function createChromeOnboardingStorage(): OnboardingStorage {
  return {
    async hasSeenTooltip(): Promise<boolean> {
      const local = getChromeLocalStorage();
      if (!local) {
        return false;
      }
      const record = await local.get(ONBOARDING_STORAGE_KEY);
      return record[ONBOARDING_STORAGE_KEY] === true;
    },
    async markTooltipSeen(): Promise<void> {
      const local = getChromeLocalStorage();
      if (!local) {
        return;
      }
      await local.set({ [ONBOARDING_STORAGE_KEY]: true });
    },
  };
}

function resolveDefaultShadowMode(): ShadowRootMode {
  return import.meta.env.MODE === 'e2e' ? 'open' : 'closed';
}

function resolveDefaultAllowLocalhost(): boolean {
  return import.meta.env.MODE === 'e2e';
}

function validateRevisionTargetText(targetText: string): RevisionOutcome | RevisionFailure | null {
  if (targetText.trim().length === 0) {
    return { ok: true, correctionCount: 0, canUndo: false };
  }
  if (targetText.length > MAX_TEXT_LENGTH_CHARS) {
    return { ok: false, error: createRevisionError('TEXT_TOO_LONG', false) };
  }
  if (!detectSensitiveContent(targetText).safe) {
    return { ok: false, error: createRevisionError('SENSITIVE_CONTENT_DETECTED', false) };
  }
  return null;
}

function buildAppliedRevisionOutcome(
  originalFullText: string,
  appliedFullText: string,
  fallbackCorrectionCount: number,
  wasPartialSelection: boolean
): RevisionOutcome {
  const normalizedOriginal = normalizeComparableText(originalFullText);
  const preparedApplied = prepareTextForAnalysis(appliedFullText);
  const errorSpansBeforeApply = computeErrorSpansFromDiff(
    normalizedOriginal,
    preparedApplied.analysisText
  );
  const correctedSpans = mapAnalysisSpansToRaw(
    preparedApplied,
    computeCorrectedSpansFromDiff(normalizedOriginal, preparedApplied.analysisText)
  );
  const resolvedCount =
    errorSpansBeforeApply.length > 0 ? errorSpansBeforeApply.length : fallbackCorrectionCount;
  return {
    ok: true,
    correctionCount: Math.max(1, resolvedCount),
    canUndo: true,
    correctedSpans,
    appliedFullText,
    wasPartialSelection,
  };
}

async function resolveTargetCorrection(
  field: EditableFieldElement,
  analysisText: string,
  hasSelection: boolean,
  revisionFetcher: TextRevisionFetcher,
  resolveCachedCorrection?: CachedCorrectionResolver
): Promise<
  Result<{ readonly correctedText: string; readonly fallbackCount: number }, RevisionError>
> {
  if (!hasSelection) {
    const cachedCorrected = resolveCachedCorrection?.(field, analysisText) ?? null;
    if (cachedCorrected !== null) {
      return { ok: true, value: { correctedText: cachedCorrected, fallbackCount: 0 } };
    }
  }
  const response = await revisionFetcher(analysisText);
  if (!response.ok) {
    return response;
  }
  return {
    ok: true,
    value: {
      correctedText: response.value.correctedText,
      fallbackCount: response.value.correctionCount,
    },
  };
}

async function applyResolvedRevision(
  field: EditableFieldElement,
  snapshot: ReturnType<typeof captureFieldSnapshot>,
  correctedText: string,
  fallbackCount: number,
  undoManager: UndoManager,
  withApplyGuard: <T>(fn: () => Promise<T>) => Promise<T>
): Promise<RevisionOutcome | RevisionFailure> {
  undoManager.captureBeforeApply(field, snapshot);
  const applied = await withApplyGuard(() => applyFieldReplacement(field, snapshot, correctedText));
  if (!applied.ok) {
    undoManager.clear(field);
    return { ok: false, error: applied.error };
  }
  const appliedFullText = captureFieldSnapshot(field).fullText;
  return buildAppliedRevisionOutcome(
    snapshot.fullText,
    appliedFullText,
    fallbackCount,
    snapshot.hasSelection
  );
}

async function runDefaultRevisionFlow(
  field: EditableFieldElement,
  undoManager: UndoManager,
  revisionFetcher: TextRevisionFetcher,
  withApplyGuard: <T>(fn: () => Promise<T>) => Promise<T>,
  resolveCachedCorrection?: CachedCorrectionResolver
): Promise<RevisionOutcome | RevisionFailure> {
  const snapshot = captureFieldSnapshot(field);
  const preparedTarget = prepareTextForAnalysis(snapshot.targetText);
  const precheck = validateRevisionTargetText(preparedTarget.analysisText);
  if (precheck) {
    return precheck;
  }

  const resolved = await resolveTargetCorrection(
    field,
    preparedTarget.analysisText,
    snapshot.hasSelection,
    revisionFetcher,
    resolveCachedCorrection
  );
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  if (hasFieldChangedSinceSnapshot(field, snapshot)) {
    return { ok: false, error: createRevisionError('CONCURRENT_EDIT_CONFLICT', false) };
  }
  if (normalizeComparableText(resolved.value.correctedText) === preparedTarget.analysisText) {
    return {
      ok: true,
      correctionCount: 0,
      canUndo: false,
      appliedFullText: snapshot.fullText,
      wasPartialSelection: snapshot.hasSelection,
    };
  }

  return applyResolvedRevision(
    field,
    snapshot,
    resolved.value.correctedText,
    resolved.value.fallbackCount,
    undoManager,
    withApplyGuard
  );
}

function isSpanEqual(
  left: SpellcheckWordSpan | undefined,
  right: SpellcheckWordSpan | undefined
): boolean {
  if (!left || !right) {
    return left === right;
  }
  return (
    left.start === right.start &&
    left.end === right.end &&
    left.description === right.description &&
    left.suggestion === right.suggestion
  );
}

function areSpansEqual(
  a: readonly SpellcheckWordSpan[],
  b: readonly SpellcheckWordSpan[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (!isSpanEqual(a[i], b[i])) {
      return false;
    }
  }
  return true;
}

function buildIssuePreviewItem(text: string, span: SpellcheckWordSpan): IssuePreviewItem {
  const display = resolveIssueDisplayDiff(text, span.start, span.end, span.suggestion);
  return {
    originalText: display.original,
    description: span.description ?? DEFAULT_ISSUE_DESCRIPTION,
    ...(display.suggestion !== undefined ? { suggestion: display.suggestion } : {}),
  };
}

interface ResolvedContentRuntimeConfig {
  readonly doc: Document;
  readonly win: Window;
  readonly allowLocalhostHttp: boolean;
  readonly onboardingStorage: OnboardingStorage;
  readonly spellcheckFetcher: SpellcheckFetcher;
  readonly aiPreviewFetcher: AiPreviewFetcher;
  readonly warmupRequester: WarmupRequester;
  readonly highlightDurationMs: number;
  readonly initialRealtimeSpellcheckEnabled: boolean;
  readonly initialRealtimeAiPreviewEnabled: boolean;
  readonly initialHasConsent: boolean;
  readonly aiPreviewDebounceMs: number;
  readonly aiPreviewSentenceEndDebounceMs: number;
  readonly aiPreviewFocusDelayMs: number;
  readonly initialColorVisionProfile: ColorVisionProfile;
  readonly initialCorrectionShortcut: CorrectionShortcutId;
  readonly initialCustomCorrectionShortcut: CustomShortcutBinding | null;
  readonly shortcutHintDurationMs: number;
}

function serializeCustomShortcut(binding: CustomShortcutBinding | null): string {
  if (!binding) {
    return '';
  }
  const mods = `${String(binding.ctrlKey)}:${String(binding.altKey)}:${String(binding.shiftKey)}:${String(binding.metaKey)}`;
  if (binding.kind === 'mouse') {
    return `mouse:${String(binding.button)}:${mods}`;
  }
  return `keyboard:${binding.key}:${binding.code}:${mods}`;
}

function areCustomShortcutsEqual(
  left: CustomShortcutBinding | null,
  right: CustomShortcutBinding | null
): boolean {
  return serializeCustomShortcut(left) === serializeCustomShortcut(right);
}

function resolveShortcutPreferences(options: ContentScriptOptions): {
  readonly initialCorrectionShortcut: CorrectionShortcutId;
  readonly initialCustomCorrectionShortcut: CustomShortcutBinding | null;
  readonly shortcutHintDurationMs: number;
} {
  return {
    initialCorrectionShortcut: options.initialCorrectionShortcut ?? DEFAULT_CORRECTION_SHORTCUT,
    initialCustomCorrectionShortcut: options.initialCustomCorrectionShortcut ?? null,
    shortcutHintDurationMs: options.shortcutHintDurationMs ?? SHORTCUT_HINT_DURATION_MS,
  };
}

function resolveRuntimePreferences(options: ContentScriptOptions): {
  readonly highlightDurationMs: number;
  readonly initialRealtimeSpellcheckEnabled: boolean;
  readonly initialRealtimeAiPreviewEnabled: boolean;
  readonly initialHasConsent: boolean;
  readonly aiPreviewDebounceMs: number;
  readonly aiPreviewSentenceEndDebounceMs: number;
  readonly aiPreviewFocusDelayMs: number;
  readonly initialColorVisionProfile: ColorVisionProfile;
  readonly initialCorrectionShortcut: CorrectionShortcutId;
  readonly initialCustomCorrectionShortcut: CustomShortcutBinding | null;
  readonly shortcutHintDurationMs: number;
} {
  return {
    highlightDurationMs: options.highlightDurationMs ?? CORRECTION_HIGHLIGHT_DURATION_MS,
    initialRealtimeSpellcheckEnabled: options.initialRealtimeSpellcheckEnabled ?? true,
    initialRealtimeAiPreviewEnabled: options.initialRealtimeAiPreviewEnabled ?? true,
    initialHasConsent: options.initialHasConsent ?? false,
    aiPreviewDebounceMs: options.aiPreviewDebounceMs ?? REALTIME_AI_PREVIEW_DEBOUNCE_MS,
    aiPreviewSentenceEndDebounceMs:
      options.aiPreviewSentenceEndDebounceMs ?? REALTIME_AI_PREVIEW_SENTENCE_END_DEBOUNCE_MS,
    aiPreviewFocusDelayMs: options.aiPreviewFocusDelayMs ?? REALTIME_AI_PREVIEW_FOCUS_DELAY_MS,
    initialColorVisionProfile: options.initialColorVisionProfile ?? 'default',
    ...resolveShortcutPreferences(options),
  };
}

function resolveContentRuntimeConfig(options: ContentScriptOptions): ResolvedContentRuntimeConfig {
  return {
    doc: options.doc ?? document,
    win: options.win ?? window,
    allowLocalhostHttp: options.allowLocalhostHttp ?? resolveDefaultAllowLocalhost(),
    onboardingStorage: options.onboardingStorage ?? createChromeOnboardingStorage(),
    spellcheckFetcher: options.spellcheckFetcher ?? requestSpellcheck,
    aiPreviewFetcher: options.aiPreviewFetcher ?? requestAiPreview,
    warmupRequester: options.warmupRequester ?? requestWarmup,
    ...resolveRuntimePreferences(options),
  };
}

class FieldUiController {
  private readonly doc: Document;
  private readonly win: Window;
  private readonly allowLocalhostHttp: boolean;
  private readonly onboardingStorage: OnboardingStorage;
  private readonly undoManager = new UndoManager();
  private readonly fieldAiCache = new WeakMap<
    EditableFieldElement,
    Map<string, CachedFieldAiPreview>
  >();
  private readonly spellcheckFetcher: SpellcheckFetcher;
  private readonly aiPreviewFetcher: AiPreviewFetcher;
  private readonly warmupRequester: WarmupRequester;
  private readonly highlightDurationMs: number;
  private readonly shortcutHintDurationMs: number;
  private readonly aiPreviewDebounceMs: number;
  private readonly aiPreviewSentenceEndDebounceMs: number;
  private readonly aiPreviewFocusDelayMs: number;
  private readonly onRevisionRequested: RevisionTriggerHandler;
  private readonly onUndoRequested: (field: EditableFieldElement) => void;
  private readonly onOpenEditorRequested: (initialText?: string) => void;
  private readonly shadowHost: ShadowHost;
  private readonly underlineOverlay: UnderlineOverlay;
  private readonly triggerButton: TriggerButton;
  private readonly tooltip: OnboardingTooltip;
  private readonly shortcutHint: ShortcutHintBubble;
  private readonly popover: StatusPopover;
  private readonly issueCard: IssuePreviewCard;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly contentMutationObserver: MutationObserver | null;
  private detachUiShield: (() => void) | null = null;
  private stopWatchingSystemTheme: (() => void) | null = null;
  private themeMode: ThemeMode = DEFAULT_THEME_MODE;

  private activeField: EditableFieldElement | null = null;
  private hasSeenTooltip = false;
  private hasLoadedPublicConfig = false;
  private isDomainDisabled = false;
  private hasConsentForActiveProvider: boolean;
  private realtimeSpellcheckEnabled: boolean;
  private realtimeAiPreviewEnabled: boolean;
  private colorVisionProfile: ColorVisionProfile;
  private correctionShortcut: CorrectionShortcutId;
  private customCorrectionShortcut: CustomShortcutBinding | null;
  private lastShortcutTriggeredAtMs = 0;
  private suppressedMouseButton: number | null = null;
  private suppressMouseUntilMs = 0;
  private hasUsedShortcutInSession = false;
  private shortcutHintShownFields = new WeakSet<EditableFieldElement>();
  private isApplyingChange = false;
  private isSpellcheckInFlight = false;
  private isAiPreviewInFlight = false;
  private lastWarmupAtMs = 0;
  private fieldContentVersion = 0;
  private spellcheckedContentVersion = -1;
  private aiPreviewedContentVersion = -1;
  private aiPreviewRetryCountForVersion = 0;
  private lastPreviewBackoffWasTransient = false;
  private aiPreviewSkipReason: PreviewSkipReason | null = null;
  private highlightContentVersion = -1;
  private rafId: number | null = null;
  private deferredFocusRafId: number | null = null;
  private spellcheckTimer: ReturnType<typeof setTimeout> | null = null;
  private aiPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  private summaryKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private spellcheckSeq = 0;
  private aiPreviewSeq = 0;
  private aiPreviewBackoffUntilMs = 0;
  private lastObservedFieldText = '';
  private lastSpellcheckedText = '';
  private lastAiPreviewedText = '';
  private currentIssues: readonly SpellcheckWordSpan[] = [];
  private highlightFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private highlightClearTimer: ReturnType<typeof setTimeout> | null = null;
  private hoverHideTimer: ReturnType<typeof setTimeout> | null = null;
  private isPointerOverIssueCard = false;
  private activeHighlightText = '';
  private activeHighlightSpans: readonly SpellcheckWordSpan[] = [];

  constructor(options: ContentScriptOptions) {
    const cfg = resolveContentRuntimeConfig(options);
    this.doc = cfg.doc;
    this.win = cfg.win;
    this.allowLocalhostHttp = cfg.allowLocalhostHttp;
    this.onboardingStorage = cfg.onboardingStorage;
    this.spellcheckFetcher = cfg.spellcheckFetcher;
    this.aiPreviewFetcher = cfg.aiPreviewFetcher;
    this.warmupRequester = cfg.warmupRequester;
    this.highlightDurationMs = cfg.highlightDurationMs;
    this.shortcutHintDurationMs = cfg.shortcutHintDurationMs;
    this.aiPreviewDebounceMs = cfg.aiPreviewDebounceMs;
    this.aiPreviewSentenceEndDebounceMs = cfg.aiPreviewSentenceEndDebounceMs;
    this.aiPreviewFocusDelayMs = cfg.aiPreviewFocusDelayMs;
    this.realtimeSpellcheckEnabled = cfg.initialRealtimeSpellcheckEnabled;
    this.realtimeAiPreviewEnabled = cfg.initialRealtimeAiPreviewEnabled;
    this.hasConsentForActiveProvider = cfg.initialHasConsent;
    this.colorVisionProfile = cfg.initialColorVisionProfile;
    this.correctionShortcut = cfg.initialCorrectionShortcut;
    this.customCorrectionShortcut = cfg.initialCustomCorrectionShortcut;

    this.onRevisionRequested = this.resolveRevisionHandler(options);
    this.onUndoRequested = this.resolveUndoHandler(options);
    this.onOpenEditorRequested =
      options.onOpenEditorRequested ??
      ((initialText?: string) => {
        void requestOpenEditor(initialText);
      });

    const ui = this.mountShadowUi(options);
    this.shadowHost = ui.shadowHost;
    this.underlineOverlay = ui.underlineOverlay;
    this.triggerButton = ui.triggerButton;
    this.tooltip = ui.tooltip;
    this.shortcutHint = ui.shortcutHint;
    this.popover = ui.popover;
    this.issueCard = ui.issueCard;
    this.resizeObserver = this.createResizeObserver();
    this.contentMutationObserver = this.createContentMutationObserver();
  }

  private createTriggerButton(
    container: HTMLElement,
    underlineOverlay: UnderlineOverlay
  ): TriggerButton {
    const triggerButton = new TriggerButton(
      container,
      () => {
        void this.handleTriggerDoubleClick();
      },
      this.doc,
      () => {
        this.handleTriggerWarmup();
      },
      () => {
        this.handleTriggerSingleClick();
      }
    );
    triggerButton.setTheme(underlineOverlay.getTheme());
    triggerButton.setCorrectionShortcut(this.correctionShortcut, this.customCorrectionShortcut);
    return triggerButton;
  }

  private mountShadowUi(options: ContentScriptOptions): {
    readonly shadowHost: ShadowHost;
    readonly underlineOverlay: UnderlineOverlay;
    readonly triggerButton: TriggerButton;
    readonly tooltip: OnboardingTooltip;
    readonly shortcutHint: ShortcutHintBubble;
    readonly popover: StatusPopover;
    readonly issueCard: IssuePreviewCard;
  } {
    const shadowHost = new ShadowHost({
      doc: this.doc,
      shadowMode: options.shadowMode ?? resolveDefaultShadowMode(),
    });
    applyThemeToElement(shadowHost.container, this.themeMode, this.win);
    const underlineOverlay = new UnderlineOverlay(shadowHost.container, this.doc, this.win);
    underlineOverlay.setColorVisionProfile(this.colorVisionProfile);
    const triggerButton = this.createTriggerButton(shadowHost.container, underlineOverlay);
    const tooltip = new OnboardingTooltip(shadowHost.container, this.doc);
    const shortcutHint = new ShortcutHintBubble(shadowHost.container, this.doc);
    const openOptions =
      options.onOpenOptionsRequested ??
      (() => {
        void requestOpenOptions();
      });
    const popover = this.createPopover(shadowHost.container, openOptions);
    const issueCard = this.createIssueCard(shadowHost.container);
    return {
      shadowHost,
      underlineOverlay,
      triggerButton,
      tooltip,
      shortcutHint,
      popover,
      issueCard,
    };
  }

  private handleOpenActiveFieldInEditor(): void {
    const field = this.activeField;
    this.hideIssueCard();
    this.popover.hide();
    if (!field?.isConnected) {
      this.onOpenEditorRequested(undefined);
      return;
    }
    const rawText = captureFieldSnapshot(field).fullText;
    const isSafeTransfer =
      rawText.trim().length > 0 &&
      rawText.length <= MAX_EDITOR_HANDOFF_CHARS &&
      detectSensitiveContent(rawText).safe;
    this.onOpenEditorRequested(isSafeTransfer ? rawText : undefined);
  }

  private createIssueCard(container: HTMLElement): IssuePreviewCard {
    return new IssuePreviewCard(
      container,
      {
        onClose: () => {
          this.hideIssueCard();
        },
        onOpenEditor: () => {
          this.handleOpenActiveFieldInEditor();
        },
        onPointerEnter: () => {
          this.isPointerOverIssueCard = true;
          this.clearHoverHideTimer();
        },
        onPointerLeave: () => {
          this.isPointerOverIssueCard = false;
          if (this.issueCard.getMode() === 'hover') {
            this.scheduleHoverCardHide();
          }
        },
      },
      this.doc
    );
  }

  private resolveRevisionHandler(options: ContentScriptOptions): RevisionTriggerHandler {
    if (options.onRevisionRequested) {
      return options.onRevisionRequested;
    }
    const fetcher = options.revisionFetcher ?? requestTextRevision;
    return (field) =>
      runDefaultRevisionFlow(
        field,
        this.undoManager,
        fetcher,
        (fn) => this.runWithApplyGuard(fn),
        (targetField, analysisText) => this.resolveCachedCorrectedText(targetField, analysisText)
      );
  }

  private resolveUndoHandler(options: ContentScriptOptions): (field: EditableFieldElement) => void {
    if (options.onUndoRequested) {
      return options.onUndoRequested;
    }
    return (field) => {
      void this.runWithApplyGuard(() => this.undoManager.undo(field)).then(() => {
        if (this.isStillActiveField(field)) {
          this.fieldContentVersion += 1;
          this.lastObservedFieldText = readNormalizedFieldText(field);
          this.lastAiPreviewedText = '';
          this.aiPreviewedContentVersion = -1;
          this.aiPreviewRetryCountForVersion = 0;
          this.lastPreviewBackoffWasTransient = false;
          this.aiPreviewSkipReason = null;
          this.triggerButton.setVerifiedClean(false);
          this.clearCorrectionHighlights();
          this.schedulePositionUpdate();
          if (this.tryRestoreCachedAiPreview(field)) {
            return;
          }
          this.scheduleSpellcheck(field, 0);
          // Texto original restaurado costuma estar no cache em RAM do Service Worker (<1 ms)
          this.scheduleAiPreview(field, 0);
        }
      });
    };
  }

  private async runWithApplyGuard<T>(fn: () => Promise<T>): Promise<T> {
    this.isApplyingChange = true;
    try {
      return await fn();
    } finally {
      this.isApplyingChange = false;
    }
  }

  private createPopover(container: HTMLElement, onOpenOptionsRequested: () => void): StatusPopover {
    return new StatusPopover(
      container,
      {
        onUndo: () => {
          if (this.activeField) {
            this.onUndoRequested(this.activeField);
            this.popover.hide();
            this.triggerButton.setVerifiedClean(false);
            this.triggerButton.setState('idle');
          }
        },
        onOpenOptions: onOpenOptionsRequested,
        onOpenEditor: () => {
          this.handleOpenActiveFieldInEditor();
        },
      },
      this.doc
    );
  }

  private createResizeObserver(): ResizeObserver | null {
    if (typeof ResizeObserver === 'undefined') {
      return null;
    }
    return new ResizeObserver(() => {
      this.schedulePositionUpdate();
    });
  }

  private createContentMutationObserver(): MutationObserver | null {
    if (typeof MutationObserver === 'undefined') {
      return null;
    }
    return new MutationObserver(() => {
      this.handleEditableDomMutation();
    });
  }

  private handleEditableDomMutation(): void {
    if (this.isApplyingChange || !this.activeField?.isConnected) {
      return;
    }
    if (isFormTextControl(this.activeField)) {
      return;
    }
    const nextText = readNormalizedFieldText(this.activeField);
    if (nextText === this.lastObservedFieldText) {
      return;
    }
    this.lastObservedFieldText = nextText;
    this.handleActiveFieldContentChanged(this.activeField, nextText);
  }

  public start(): () => void {
    void this.loadOnboardingState();
    this.detachUiShield = attachUiEventShield(this.win, (event) => {
      this.shadowHost.forwardShieldedMouseEvent(event);
    });
    this.stopWatchingSystemTheme = watchSystemThemeChange(this.win, () => {
      applyThemeToElement(this.shadowHost.container, this.themeMode, this.win);
    });
    this.doc.addEventListener('focusin', this.handleFocusIn, true);
    this.doc.addEventListener('focusout', this.handleFocusOut, true);
    this.doc.addEventListener('input', this.handleUserInput, true);
    this.doc.addEventListener('click', this.handleDocumentClick, true);
    this.doc.addEventListener('mousemove', this.handleMouseMove, { passive: true });
    this.doc.addEventListener('pointerdown', this.handleOutsidePointerDown, true);
    this.doc.addEventListener('mousedown', this.handleDocumentMouseDown, true);
    this.doc.addEventListener('mouseup', this.handleSuppressedMouseFollowup, true);
    this.doc.addEventListener('auxclick', this.handleSuppressedMouseFollowup, true);
    this.doc.addEventListener('contextmenu', this.handleSuppressedMouseFollowup, true);
    this.doc.addEventListener('keydown', this.handleKeyDown, true);
    this.doc.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.win.addEventListener('focus', this.handleWindowFocus);
    this.win.addEventListener('scroll', this.handleViewportChange, {
      capture: true,
      passive: true,
    });
    this.win.addEventListener('resize', this.handleViewportChange, { passive: true });
    getChromeStorageOnChanged()?.addListener(this.handleStorageChanged);
    this.syncActiveElement();

    return () => {
      this.destroy();
    };
  }

  private readonly handleStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ): void => {
    if (areaName !== 'local') {
      return;
    }
    if (STORAGE_KEYS.geminiApiKey in changes) {
      this.aiPreviewBackoffUntilMs = 0;
      this.aiPreviewRetryCountForVersion = 0;
      this.lastPreviewBackoffWasTransient = false;
      this.aiPreviewSkipReason = null;
    }
    if (
      STORAGE_KEYS.settings in changes ||
      STORAGE_KEYS.geminiApiKey in changes ||
      ONBOARDING_STORAGE_KEY in changes
    ) {
      void this.loadOnboardingState();
    }
  };

  private async loadOnboardingState(): Promise<void> {
    try {
      const publicConfig = await requestPublicConfig();
      if (publicConfig) {
        this.hasLoadedPublicConfig = true;
        this.isDomainDisabled = publicConfig.isDomainDisabled;
        this.hasSeenTooltip = publicConfig.hasSeenOnboardingTooltip;
        this.hasConsentForActiveProvider = publicConfig.hasConsentForActiveProvider;
        this.applyCorrectionShortcut(
          publicConfig.correctionShortcut,
          publicConfig.customCorrectionShortcut
        );
        this.applySpellcheckPreferences(
          publicConfig.realtimeSpellcheckEnabled,
          publicConfig.realtimeAiPreviewEnabled,
          publicConfig.colorVisionProfile
        );
        this.themeMode = publicConfig.themeMode;
        applyThemeToElement(this.shadowHost.container, this.themeMode, this.win);
      } else {
        this.hasSeenTooltip = await this.onboardingStorage.hasSeenTooltip();
      }
      if (this.isDomainDisabled) {
        this.detachField();
        return;
      }
      if (this.hasSeenTooltip) {
        this.tooltip.hide();
        this.triggerButton.setDescribedBy(null);
        this.maybeShowShortcutHintForActiveField();
      }
      if (!this.activeField) {
        this.syncActiveElement();
      }
    } catch {
      this.hasSeenTooltip = false;
      logSafe('warn', { event: 'onboarding_storage_read_failed' });
    }
  }

  private applyCorrectionShortcut(
    shortcut: CorrectionShortcutId,
    customBinding: CustomShortcutBinding | null
  ): void {
    const unchanged =
      this.correctionShortcut === shortcut &&
      areCustomShortcutsEqual(this.customCorrectionShortcut, customBinding);
    if (unchanged) {
      return;
    }
    this.correctionShortcut = shortcut;
    this.customCorrectionShortcut = customBinding;
    this.lastShortcutTriggeredAtMs = 0;
    this.hasUsedShortcutInSession = false;
    this.shortcutHintShownFields = new WeakSet<EditableFieldElement>();
    this.shortcutHint.hide();
    this.triggerButton.setCorrectionShortcut(shortcut, customBinding);
    if (this.activeField?.isConnected) {
      this.refreshOpenIssueCard(this.activeField);
      this.maybeShowShortcutHintForActiveField();
    }
  }

  private syncAiPreviewPreferenceChange(prevCanAi: boolean, field: EditableFieldElement): void {
    if (!this.canRunAiPreview()) {
      this.cancelAiPreview();
      if (prevCanAi) {
        this.scheduleSpellcheck(field, 0);
      }
      return;
    }
    this.schedulePendingAiPreviewIfNeeded(field);
  }

  private applySpellcheckPreferences(
    enabled: boolean,
    aiPreviewEnabled: boolean,
    profile: ColorVisionProfile
  ): void {
    const needsOfflineRescan = !this.realtimeSpellcheckEnabled && enabled;
    const prevCanAi = this.canRunAiPreview();
    this.realtimeSpellcheckEnabled = enabled;
    this.realtimeAiPreviewEnabled = aiPreviewEnabled;
    this.colorVisionProfile = profile;
    this.underlineOverlay.setColorVisionProfile(profile);
    this.triggerButton.setTheme(this.underlineOverlay.getTheme());

    const activeField = this.activeField?.isConnected ? this.activeField : null;
    if (activeField) {
      this.renderActiveHighlights(activeField);
    }
    if (!enabled) {
      this.clearSpellcheckState();
      return;
    }
    if (!activeField) {
      if (!this.canRunAiPreview()) {
        this.cancelAiPreview();
      }
      return;
    }
    this.refreshActiveFieldUnderlines(activeField, needsOfflineRescan);
    this.syncAiPreviewPreferenceChange(prevCanAi, activeField);
  }

  private getFieldAiCacheEntry(
    field: EditableFieldElement,
    analysisText: string
  ): CachedFieldAiPreview | null {
    const bucket = this.fieldAiCache.get(field);
    if (!bucket) {
      return null;
    }
    const fingerprint = computeTextFingerprint(analysisText);
    const entry = bucket.get(fingerprint);
    if (!entry) {
      return null;
    }
    bucket.delete(fingerprint);
    bucket.set(fingerprint, entry);
    return entry;
  }

  private storeFieldAiCacheEntry(field: EditableFieldElement, entry: CachedFieldAiPreview): void {
    let bucket = this.fieldAiCache.get(field);
    if (!bucket) {
      bucket = new Map<string, CachedFieldAiPreview>();
      this.fieldAiCache.set(field, bucket);
    }
    if (bucket.has(entry.textFingerprint)) {
      bucket.delete(entry.textFingerprint);
    } else if (bucket.size >= MAX_FIELD_AI_CACHE_ENTRIES) {
      const oldestKey = bucket.keys().next().value;
      if (oldestKey !== undefined) {
        bucket.delete(oldestKey);
      }
    }
    bucket.set(entry.textFingerprint, entry);
  }

  private resolveCachedCorrectedText(
    field: EditableFieldElement,
    analysisText: string
  ): string | null {
    const cached = this.getFieldAiCacheEntry(field, analysisText);
    return cached?.correctedText ?? null;
  }

  private tryRestoreCachedCleanStatus(field: EditableFieldElement): boolean {
    const rawText = captureFieldSnapshot(field).fullText;
    const prepared = prepareTextForAnalysis(rawText);
    if (prepared.analysisText.trim().length === 0) {
      return false;
    }
    const cached = this.getFieldAiCacheEntry(field, prepared.analysisText);
    if (!cached || !cached.verifiedClean || cached.issues.length > 0) {
      return false;
    }
    this.lastAiPreviewedText = prepared.analysisText;
    this.aiPreviewedContentVersion = this.fieldContentVersion;
    this.aiPreviewSkipReason = null;
    this.applyDetectedIssues(field, rawText, this.fieldContentVersion, [], true);
    return true;
  }

  private tryRestoreCachedAiPreview(field: EditableFieldElement): boolean {
    if (!this.canRunAiPreview()) {
      return false;
    }
    const rawText = captureFieldSnapshot(field).fullText;
    const prepared = prepareTextForAnalysis(rawText);
    const cached = this.getFieldAiCacheEntry(field, prepared.analysisText);
    if (!cached) {
      return false;
    }
    const mappedIssues = mapAnalysisSpansToRaw(prepared, cached.issues);
    this.lastAiPreviewedText = prepared.analysisText;
    this.aiPreviewedContentVersion = this.fieldContentVersion;
    this.aiPreviewSkipReason = null;
    this.applyDetectedIssues(
      field,
      rawText,
      this.fieldContentVersion,
      mappedIssues,
      cached.verifiedClean
    );
    return true;
  }

  private schedulePendingAiPreviewIfNeeded(field: EditableFieldElement): void {
    if (
      this.canRunAiPreview() &&
      this.aiPreviewedContentVersion !== this.fieldContentVersion &&
      this.triggerButton.getState() === 'idle'
    ) {
      if (this.tryRestoreCachedAiPreview(field)) {
        return;
      }
      this.scheduleAiPreview(field, this.aiPreviewFocusDelayMs);
    }
  }

  private refreshActiveFieldUnderlines(field: EditableFieldElement, needsRescan: boolean): void {
    if (needsRescan) {
      this.scheduleSpellcheck(field, 0);
      return;
    }
    this.renderActiveUnderlines(field);
    this.triggerButton.setIssueCount(this.currentIssues.length, this.underlineOverlay.getTheme());
    this.syncTriggerCheckingState();
    this.refreshOpenIssueCard(field);
  }

  private resolveAiPreviewInputDelay(text: string): number {
    if (SENTENCE_END_PATTERN.test(text)) {
      return Math.min(this.aiPreviewDebounceMs, this.aiPreviewSentenceEndDebounceMs);
    }
    return this.aiPreviewDebounceMs;
  }

  private handleActiveFieldContentChanged(
    field: EditableFieldElement,
    normalizedText: string
  ): void {
    this.fieldContentVersion += 1;
    this.aiPreviewedContentVersion = -1;
    this.aiPreviewRetryCountForVersion = 0;
    this.lastPreviewBackoffWasTransient = false;
    this.aiPreviewSkipReason = null;
    this.lastAiPreviewedText = '';
    this.lastShortcutTriggeredAtMs = 0;
    this.triggerButton.setVerifiedClean(false);
    const state = this.triggerButton.getState();
    if (state === 'success' || state === 'error') {
      this.popover.hide();
      this.triggerButton.setState('idle');
      this.maybeShowShortcutHintForActiveField();
    }
    this.clearCorrectionHighlights();
    this.hideIssueCard();
    this.schedulePositionUpdate();
    if (this.realtimeSpellcheckEnabled) {
      this.underlineOverlay.clear();
      this.scheduleSpellcheck(field, REALTIME_SPELLCHECK_DEBOUNCE_MS);
      this.scheduleAiPreview(field, this.resolveAiPreviewInputDelay(normalizedText));
    }
  }

  private isInsideOwnUi(target: EventTarget | null): boolean {
    if (!(target instanceof Node)) {
      return false;
    }
    if (this.shadowHost.hostElement.contains(target)) {
      return true;
    }
    const root = target.getRootNode();
    return root instanceof ShadowRoot && root.host === this.shadowHost.hostElement;
  }

  private cancelDeferredFocusSync(): void {
    if (this.deferredFocusRafId !== null) {
      this.win.cancelAnimationFrame(this.deferredFocusRafId);
      this.deferredFocusRafId = null;
    }
  }

  private scheduleDeferredFocusSync(candidate: EditableFieldElement): void {
    this.cancelDeferredFocusSync();
    this.deferredFocusRafId = this.win.requestAnimationFrame(() => {
      this.deferredFocusRafId = null;
      if (this.isDomainDisabled || !candidate.isConnected) {
        return;
      }
      const active = resolveDeepActiveElement(this.doc);
      if (active && (active === candidate || candidate.contains(active))) {
        this.syncActiveElement();
      }
    });
  }

  private syncActiveElement(): void {
    if (this.isDomainDisabled) {
      this.detachField();
      return;
    }
    const active = resolveDeepActiveElement(this.doc);
    if (!active || this.isInsideOwnUi(active)) {
      return;
    }
    const detected = detectEligibleField(active, {
      allowLocalhostHttp: this.allowLocalhostHttp,
    });
    if (detected?.eligibility.allowed) {
      this.attachField(detected.element);
    }
  }

  private isTargetInsideActiveField(target: EventTarget | null): boolean {
    return this.activeField !== null && target instanceof Node && this.activeField.contains(target);
  }

  private tryAttachFromFallbackTarget(target: EventTarget | null): void {
    const detected = detectEligibleField(target ?? resolveDeepActiveElement(this.doc), {
      allowLocalhostHttp: this.allowLocalhostHttp,
    });
    if (detected?.eligibility.allowed) {
      this.attachField(detected.element);
    }
  }

  private readonly handleUserInput = (event: Event): void => {
    if (this.isApplyingChange || this.isDomainDisabled) {
      return;
    }
    const target = resolveEventTarget(event);
    if (!this.isTargetInsideActiveField(target)) {
      this.tryAttachFromFallbackTarget(target);
      return;
    }
    if (!this.activeField) {
      return;
    }
    const nextText = readNormalizedFieldText(this.activeField);
    if (!isFormTextControl(this.activeField) && nextText === this.lastObservedFieldText) {
      return;
    }
    this.lastObservedFieldText = nextText;
    this.handleActiveFieldContentChanged(this.activeField, nextText);
  };

  private readonly handleFocusIn = (event: FocusEvent): void => {
    const target = resolveEventTarget(event);
    if (this.isInsideOwnUi(target)) {
      return;
    }
    if (this.isDomainDisabled) {
      this.detachField();
      return;
    }

    const detected = detectEligibleField(target, {
      allowLocalhostHttp: this.allowLocalhostHttp,
    });

    if (!detected || !detected.eligibility.allowed) {
      this.detachField();
      if (
        detected &&
        !detected.eligibility.allowed &&
        detected.eligibility.reason === 'HIDDEN_FIELD'
      ) {
        this.scheduleDeferredFocusSync(detected.element);
      }
      return;
    }

    this.attachField(detected.element);
  };

  private readonly handleFocusOut = (event: FocusEvent): void => {
    if (!this.activeField) {
      return;
    }
    const blurredTarget = resolveEventTarget(event);
    if (
      blurredTarget instanceof Node &&
      !this.activeField.contains(blurredTarget) &&
      !this.isInsideOwnUi(blurredTarget)
    ) {
      return;
    }
    const nextTarget = event.relatedTarget;
    if (this.isInsideOwnUi(nextTarget)) {
      return;
    }
    if (nextTarget instanceof Node && this.activeField.contains(nextTarget)) {
      return;
    }
    this.detachField();
  };

  private readonly handleDocumentClick = (event: Event): void => {
    if (this.activeField || this.isDomainDisabled) {
      return;
    }
    if (this.isInsideOwnUi(resolveEventTarget(event))) {
      return;
    }
    this.syncActiveElement();
  };

  private readonly handleWindowFocus = (): void => {
    if (!this.activeField) {
      this.syncActiveElement();
      return;
    }
    this.schedulePositionUpdate();
    this.maybeShowShortcutHintForActiveField();
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.doc.hidden) {
      return;
    }
    if (!this.activeField) {
      this.syncActiveElement();
      return;
    }
    this.maybeShowShortcutHintForActiveField();
  };

  private readonly handleViewportChange = (): void => {
    this.schedulePositionUpdate();
  };

  private startInitialFieldChecks(field: EditableFieldElement): void {
    if (!this.realtimeSpellcheckEnabled) {
      this.tryRestoreCachedCleanStatus(field);
      return;
    }
    if (this.tryRestoreCachedAiPreview(field) || this.tryRestoreCachedCleanStatus(field)) {
      return;
    }
    this.scheduleSpellcheck(field, 0);
    this.scheduleAiPreview(field, this.aiPreviewFocusDelayMs);
  }

  private attachField(field: EditableFieldElement): void {
    this.cancelDeferredFocusSync();
    const fieldChanged = this.activeField !== field;
    if (fieldChanged) {
      this.resizeObserver?.disconnect();
      this.contentMutationObserver?.disconnect();
      this.fieldContentVersion += 1;
      this.clearSpellcheckState();
      this.clearCorrectionHighlights();
      this.activeField = field;
      this.lastObservedFieldText = readNormalizedFieldText(field);
      this.resizeObserver?.observe(field);
      if (!isFormTextControl(field)) {
        this.contentMutationObserver?.observe(field, {
          characterData: true,
          childList: true,
          subtree: true,
        });
      }
      this.triggerButton.resetDebounce();
      this.lastShortcutTriggeredAtMs = 0;
      this.triggerButton.setState('idle');
      this.popover.hide();
      if (!this.hasLoadedPublicConfig) {
        void this.loadOnboardingState();
      }
    }
    this.updateOverlayPosition();
    if (fieldChanged) {
      this.startInitialFieldChecks(field);
      this.maybeShowShortcutHintForActiveField();
    }
  }

  private detachField(): void {
    this.cancelDeferredFocusSync();
    this.resizeObserver?.disconnect();
    this.contentMutationObserver?.disconnect();
    this.clearSpellcheckState();
    this.clearCorrectionHighlights();
    this.activeField = null;
    this.lastObservedFieldText = '';
    this.lastShortcutTriggeredAtMs = 0;
    this.shadowHost.ensureMounted(null);
    this.triggerButton.hide();
    this.triggerButton.setState('idle');
    this.triggerButton.setDescribedBy(null);
    this.tooltip.hide();
    this.shortcutHint.hide();
    this.popover.hide();
    this.hideIssueCard();
  }

  private clearSpellcheckTimers(): void {
    if (this.spellcheckTimer !== null) {
      clearTimeout(this.spellcheckTimer);
      this.spellcheckTimer = null;
    }
    if (this.aiPreviewTimer !== null) {
      clearTimeout(this.aiPreviewTimer);
      this.aiPreviewTimer = null;
    }
  }

  private cancelAiPreview(): void {
    if (this.aiPreviewTimer !== null) {
      clearTimeout(this.aiPreviewTimer);
      this.aiPreviewTimer = null;
    }
    this.aiPreviewSeq += 1;
    this.isAiPreviewInFlight = false;
    this.aiPreviewedContentVersion = -1;
    this.aiPreviewRetryCountForVersion = 0;
    this.lastPreviewBackoffWasTransient = false;
    this.aiPreviewSkipReason = null;
    this.lastAiPreviewedText = '';
    this.syncTriggerCheckingState();
  }

  private clearSpellcheckState(): void {
    this.clearSpellcheckTimers();
    this.spellcheckSeq += 1;
    this.aiPreviewSeq += 1;
    this.isSpellcheckInFlight = false;
    this.isAiPreviewInFlight = false;
    this.spellcheckedContentVersion = -1;
    this.aiPreviewedContentVersion = -1;
    this.aiPreviewRetryCountForVersion = 0;
    this.lastPreviewBackoffWasTransient = false;
    this.aiPreviewSkipReason = null;
    this.lastSpellcheckedText = '';
    this.lastAiPreviewedText = '';
    this.currentIssues = [];
    this.triggerButton.setAnalyzing(false);
    this.underlineOverlay.clear();
    this.triggerButton.setVerifiedClean(false);
    this.triggerButton.setIssueCount(0, this.underlineOverlay.getTheme());
    this.triggerButton.setBadgeMode('final', false);
    this.hideIssueCard();
  }

  private clearCorrectionHighlights(): void {
    if (this.highlightFadeTimer !== null) {
      clearTimeout(this.highlightFadeTimer);
      this.highlightFadeTimer = null;
    }
    if (this.highlightClearTimer !== null) {
      clearTimeout(this.highlightClearTimer);
      this.highlightClearTimer = null;
    }
    this.highlightContentVersion = -1;
    this.activeHighlightText = '';
    this.activeHighlightSpans = [];
    this.underlineOverlay.clearHighlights();
  }

  private showCorrectionHighlights(
    field: EditableFieldElement,
    appliedText: string,
    spans: readonly SpellcheckWordSpan[]
  ): void {
    this.clearCorrectionHighlights();
    if (spans.length === 0) {
      return;
    }
    this.activeHighlightText = appliedText;
    this.activeHighlightSpans = spans;
    this.highlightContentVersion = this.fieldContentVersion;
    this.underlineOverlay.setHighlightsFading(false);
    this.underlineOverlay.renderHighlights(field, spans, {
      contentVersion: this.highlightContentVersion,
    });

    const fadeDelay = Math.max(0, this.highlightDurationMs - 500);
    this.highlightFadeTimer = setTimeout(() => {
      this.highlightFadeTimer = null;
      this.underlineOverlay.setHighlightsFading(true);
    }, fadeDelay);
    this.highlightClearTimer = setTimeout(() => {
      this.highlightClearTimer = null;
      this.clearCorrectionHighlights();
    }, this.highlightDurationMs);
  }

  private matchesCachedTextVersion(
    field: EditableFieldElement,
    expectedVersion: number,
    expectedText: string
  ): boolean {
    if (this.fieldContentVersion !== expectedVersion) {
      return false;
    }
    if (isFormTextControl(field)) {
      return field.value === expectedText;
    }
    return true;
  }

  private renderActiveHighlights(field: EditableFieldElement, fieldRect?: DOMRectReadOnly): void {
    if (this.activeHighlightSpans.length === 0) {
      return;
    }
    if (
      !this.matchesCachedTextVersion(field, this.highlightContentVersion, this.activeHighlightText)
    ) {
      this.clearCorrectionHighlights();
      return;
    }
    this.underlineOverlay.renderHighlights(field, this.activeHighlightSpans, {
      contentVersion: this.highlightContentVersion,
      ...(fieldRect ? { fieldRect } : {}),
    });
  }

  private scheduleSpellcheck(field: EditableFieldElement, delayMs: number): void {
    if (!this.realtimeSpellcheckEnabled || this.isDomainDisabled) {
      return;
    }
    if (this.spellcheckTimer !== null) {
      clearTimeout(this.spellcheckTimer);
      this.spellcheckTimer = null;
    }
    const seq = ++this.spellcheckSeq;
    this.isSpellcheckInFlight = false;
    this.syncTriggerCheckingState();
    const run = (): void => {
      this.spellcheckTimer = null;
      void this.executeSpellcheck(field, seq);
    };
    if (delayMs <= 0) {
      run();
      return;
    }
    this.spellcheckTimer = setTimeout(run, delayMs);
  }

  private canRunAiPreview(): boolean {
    return (
      this.realtimeSpellcheckEnabled &&
      this.realtimeAiPreviewEnabled &&
      this.hasConsentForActiveProvider &&
      !this.isDomainDisabled
    );
  }

  private resolveEffectiveAiPreviewDelay(delayMs: number): number | null {
    const backoffRemainingMs = this.aiPreviewBackoffUntilMs - Date.now();
    if (backoffRemainingMs > PREVIEW_MAX_AUTO_RETRY_DELAY_MS) {
      return null;
    }
    return backoffRemainingMs > 0 ? Math.max(delayMs, backoffRemainingMs + 50) : delayMs;
  }

  private isObservedTextEligibleForAiPreview(): boolean {
    const trimmedLen = this.lastObservedFieldText.trim().length;
    if (
      trimmedLen < REALTIME_AI_PREVIEW_MIN_CHARS ||
      this.lastObservedFieldText.length > MAX_TEXT_LENGTH_CHARS
    ) {
      return false;
    }
    return detectSensitiveContent(this.lastObservedFieldText).safe;
  }

  private isActivelyCheckingErrors(): boolean {
    if (this.isAiPreviewInFlight) {
      return true;
    }
    return !this.canRunAiPreview() && this.isSpellcheckInFlight;
  }

  private resolveTriggerBadgeState(): {
    readonly mode: BadgeDisplayMode;
    readonly degraded: boolean;
  } {
    if (
      !this.canRunAiPreview() ||
      this.aiPreviewedContentVersion === this.fieldContentVersion ||
      !this.isObservedTextEligibleForAiPreview()
    ) {
      return { mode: 'final', degraded: false };
    }
    if (this.isAiPreviewInFlight) {
      return {
        mode: this.currentIssues.length > 0 ? 'partial' : 'analyzing',
        degraded: false,
      };
    }
    if (this.aiPreviewTimer !== null) {
      return {
        mode: this.currentIssues.length > 0 ? 'partial' : 'final',
        degraded: false,
      };
    }
    if (this.aiPreviewSkipReason !== null) {
      return { mode: 'partial', degraded: true };
    }
    return { mode: 'final', degraded: false };
  }

  private syncTriggerCheckingState(): void {
    this.triggerButton.setAnalyzing(this.isActivelyCheckingErrors());
    this.syncTriggerBadgeMode();
  }

  private syncTriggerBadgeMode(): void {
    const next = this.resolveTriggerBadgeState();
    this.triggerButton.setBadgeMode(next.mode, next.degraded);
  }

  private scheduleAiPreview(field: EditableFieldElement, delayMs: number): void {
    if (this.aiPreviewTimer !== null) {
      clearTimeout(this.aiPreviewTimer);
      this.aiPreviewTimer = null;
    }
    this.aiPreviewSeq += 1;
    this.isAiPreviewInFlight = false;
    this.syncTriggerCheckingState();
    if (!this.canRunAiPreview()) {
      return;
    }
    const effectiveDelayMs = this.resolveEffectiveAiPreviewDelay(delayMs);
    if (effectiveDelayMs === null) {
      return;
    }
    const seq = this.aiPreviewSeq;
    const run = (): void => {
      this.aiPreviewTimer = null;
      void this.executeAiPreview(field, seq);
    };
    if (effectiveDelayMs <= 0) {
      run();
      return;
    }
    this.aiPreviewTimer = setTimeout(run, effectiveDelayMs);
    this.syncTriggerCheckingState();
  }

  private isTextSnapshotStillValid(
    field: EditableFieldElement,
    expectedVersion: number,
    expectedNormalizedText: string
  ): boolean {
    return (
      this.fieldContentVersion === expectedVersion &&
      readNormalizedFieldText(field) === expectedNormalizedText
    );
  }

  private clearSpellcheckIssuesForText(text: string, version: number): void {
    this.currentIssues = [];
    this.lastSpellcheckedText = text;
    this.spellcheckedContentVersion = version;
    this.underlineOverlay.clear();
    this.triggerButton.setVerifiedClean(false);
    this.triggerButton.setIssueCount(0, this.underlineOverlay.getTheme());
    if (this.issueCard.getMode() === 'hover') {
      this.hideIssueCard();
    } else if (this.issueCard.getMode() === 'summary' && this.activeField?.isConnected) {
      this.renderSummaryCard(this.activeField);
    }
  }

  private isEligibleForOfflineSpellcheck(text: string): boolean {
    return (
      text.trim().length > 0 &&
      text.length <= MAX_TEXT_LENGTH_CHARS &&
      detectSensitiveContent(text).safe
    );
  }

  private isSpellcheckResultCurrent(
    field: EditableFieldElement,
    seq: number,
    startedVersion: number,
    analysisText: string
  ): boolean {
    return (
      seq === this.spellcheckSeq &&
      this.isStillActiveField(field) &&
      this.aiPreviewedContentVersion !== startedVersion &&
      this.isTextSnapshotStillValid(field, startedVersion, analysisText)
    );
  }

  private async fetchSpellcheckIssues(
    seq: number,
    analysisText: string
  ): Promise<readonly SpellcheckWordSpan[]> {
    this.isSpellcheckInFlight = true;
    this.syncTriggerCheckingState();
    try {
      return await this.spellcheckFetcher(analysisText);
    } catch (error) {
      if (seq === this.spellcheckSeq) {
        this.isSpellcheckInFlight = false;
        this.syncTriggerCheckingState();
      }
      throw error;
    }
  }

  private async executeSpellcheck(field: EditableFieldElement, seq: number): Promise<void> {
    if (!this.isStillActiveField(field) || !this.realtimeSpellcheckEnabled) {
      return;
    }
    const startedVersion = this.fieldContentVersion;
    const rawText = captureFieldSnapshot(field).fullText;
    const prepared = prepareTextForAnalysis(rawText);
    if (!this.isEligibleForOfflineSpellcheck(prepared.analysisText)) {
      this.clearSpellcheckIssuesForText(rawText, startedVersion);
      this.syncTriggerCheckingState();
      return;
    }

    const issues = await this.fetchSpellcheckIssues(seq, prepared.analysisText);
    if (seq === this.spellcheckSeq) {
      this.isSpellcheckInFlight = false;
    }
    if (!this.isSpellcheckResultCurrent(field, seq, startedVersion, prepared.analysisText)) {
      this.syncTriggerCheckingState();
      return;
    }

    const currentRaw = captureFieldSnapshot(field).fullText;
    const currentPrepared = prepareTextForAnalysis(currentRaw);
    const mappedIssues = mapAnalysisSpansToRaw(currentPrepared, issues);
    this.applyDetectedIssues(field, currentRaw, startedVersion, mappedIssues);
  }

  private isEligibleForAiPreviewText(normalizedText: string): boolean {
    if (normalizedText.trim().length < REALTIME_AI_PREVIEW_MIN_CHARS) {
      return false;
    }
    if (
      normalizedText.length > MAX_TEXT_LENGTH_CHARS ||
      normalizedText === this.lastAiPreviewedText
    ) {
      return false;
    }
    return detectSensitiveContent(normalizedText).safe;
  }

  private canStartAiPreviewNow(field: EditableFieldElement): boolean {
    return (
      this.isStillActiveField(field) &&
      this.canRunAiPreview() &&
      this.triggerButton.getState() === 'idle' &&
      Date.now() >= this.aiPreviewBackoffUntilMs
    );
  }

  private recordPreviewBackoff(retryAfterMs: number | undefined): void {
    if (retryAfterMs !== undefined && retryAfterMs > 0) {
      this.aiPreviewBackoffUntilMs = Date.now() + retryAfterMs;
      this.lastPreviewBackoffWasTransient = retryAfterMs <= PREVIEW_TRANSIENT_BACKOFF_MS;
    }
  }

  private resolveEffectiveSkipReason(
    skipReason: PreviewSkipReason | undefined,
    retryAfterMs: number | undefined
  ): PreviewSkipReason | null {
    if (skipReason !== undefined) {
      return skipReason;
    }
    if (retryAfterMs === undefined || retryAfterMs <= 0) {
      return null;
    }
    return retryAfterMs > PREVIEW_TRANSIENT_BACKOFF_MS ? 'rate_limited' : 'transient_error';
  }

  private handleSkippedAiPreview(
    field: EditableFieldElement,
    startedVersion: number,
    normalizedText: string,
    skipReason: PreviewSkipReason | undefined,
    retryAfterMs: number | undefined
  ): void {
    this.aiPreviewSkipReason = this.resolveEffectiveSkipReason(skipReason, retryAfterMs);
    this.recordPreviewBackoff(retryAfterMs);
    if (
      retryAfterMs === undefined ||
      retryAfterMs <= 0 ||
      retryAfterMs > PREVIEW_MAX_AUTO_RETRY_DELAY_MS ||
      this.aiPreviewRetryCountForVersion >= MAX_AI_PREVIEW_AUTO_RETRIES_PER_VERSION
    ) {
      this.syncTriggerCheckingState();
      return;
    }
    if (!this.isTextSnapshotStillValid(field, startedVersion, normalizedText)) {
      this.syncTriggerCheckingState();
      return;
    }
    this.aiPreviewRetryCountForVersion += 1;
    this.scheduleAiPreview(field, retryAfterMs + 50);
  }

  private commitAiPreviewResult(
    field: EditableFieldElement,
    startedVersion: number,
    analysisText: string,
    issues: readonly SpellcheckWordSpan[],
    correctedText?: string
  ): void {
    const currentRaw = captureFieldSnapshot(field).fullText;
    const currentPrepared = prepareTextForAnalysis(currentRaw);
    const mappedIssues = mapAnalysisSpansToRaw(currentPrepared, issues);
    this.lastAiPreviewedText = analysisText;
    this.aiPreviewedContentVersion = startedVersion;
    this.aiPreviewRetryCountForVersion = 0;
    this.lastPreviewBackoffWasTransient = false;
    this.aiPreviewSkipReason = null;
    const verifiedClean = issues.length === 0 && analysisText.trim().length > 0;
    this.storeFieldAiCacheEntry(field, {
      textFingerprint: computeTextFingerprint(analysisText),
      issues,
      ...(correctedText !== undefined ? { correctedText } : {}),
      verifiedClean,
    });
    this.applyDetectedIssues(field, currentRaw, startedVersion, mappedIssues, verifiedClean);
  }

  private applyAiPreviewResponse(
    field: EditableFieldElement,
    startedVersion: number,
    analysisText: string,
    result: AiPreviewResult
  ): void {
    if (result.source !== 'ai') {
      this.handleSkippedAiPreview(
        field,
        startedVersion,
        analysisText,
        result.skipReason,
        result.retryAfterMs
      );
      if (this.issueCard.getMode() === 'summary') {
        this.renderSummaryCard(field);
      }
      return;
    }
    if (!this.isTextSnapshotStillValid(field, startedVersion, analysisText)) {
      this.syncTriggerCheckingState();
      return;
    }
    this.commitAiPreviewResult(
      field,
      startedVersion,
      analysisText,
      result.issues,
      result.correctedText
    );
  }

  private async executeAiPreview(field: EditableFieldElement, seq: number): Promise<void> {
    if (!this.canStartAiPreviewNow(field)) {
      this.syncTriggerCheckingState();
      return;
    }

    const startedVersion = this.fieldContentVersion;
    const prepared = prepareTextForAnalysis(captureFieldSnapshot(field).fullText);
    if (!this.isEligibleForAiPreviewText(prepared.analysisText)) {
      this.syncTriggerCheckingState();
      return;
    }

    this.isAiPreviewInFlight = true;
    this.aiPreviewSkipReason = null;
    this.syncTriggerCheckingState();
    let result: AiPreviewResult;
    try {
      result = await this.aiPreviewFetcher(prepared.analysisText);
    } catch (error) {
      if (seq === this.aiPreviewSeq) {
        this.isAiPreviewInFlight = false;
        this.syncTriggerCheckingState();
      }
      throw error;
    }
    if (seq !== this.aiPreviewSeq || !this.isStillActiveField(field)) {
      return;
    }
    this.isAiPreviewInFlight = false;
    this.applyAiPreviewResponse(field, startedVersion, prepared.analysisText, result);
  }

  private isSameDetectedIssuesState(
    text: string,
    version: number,
    issues: readonly SpellcheckWordSpan[],
    nextClean: boolean
  ): boolean {
    return (
      this.spellcheckedContentVersion === version &&
      this.lastSpellcheckedText === text &&
      this.triggerButton.isVerifiedClean() === nextClean &&
      areSpansEqual(this.currentIssues, issues)
    );
  }

  private applyDetectedIssues(
    field: EditableFieldElement,
    text: string,
    version: number,
    issues: readonly SpellcheckWordSpan[],
    verifiedClean = false
  ): void {
    const nextClean = verifiedClean && issues.length === 0 && text.trim().length > 0;
    const unchanged = this.isSameDetectedIssuesState(text, version, issues, nextClean);
    this.lastSpellcheckedText = text;
    this.spellcheckedContentVersion = version;
    if (unchanged) {
      this.syncTriggerCheckingState();
      if (this.issueCard.getMode() === 'summary') {
        this.renderSummaryCard(field);
      }
      return;
    }
    this.currentIssues = issues;
    if (issues.length > 0 && this.triggerButton.getState() === 'success') {
      this.triggerButton.setState('idle');
    }
    this.renderActiveUnderlines(field);
    this.triggerButton.setIssueCount(issues.length, this.underlineOverlay.getTheme());
    this.triggerButton.setVerifiedClean(nextClean);
    this.syncTriggerCheckingState();
    this.refreshOpenIssueCard(field);
  }

  private renderActiveUnderlines(field: EditableFieldElement, fieldRect?: DOMRectReadOnly): void {
    if (!this.realtimeSpellcheckEnabled || this.currentIssues.length === 0) {
      this.underlineOverlay.clear();
      return;
    }
    if (
      !this.matchesCachedTextVersion(
        field,
        this.spellcheckedContentVersion,
        this.lastSpellcheckedText
      )
    ) {
      this.underlineOverlay.clear();
      return;
    }
    this.underlineOverlay.render(field, this.currentIssues, {
      contentVersion: this.spellcheckedContentVersion,
      ...(fieldRect ? { fieldRect } : {}),
    });
  }

  private schedulePositionUpdate(): void {
    if (!this.activeField || this.rafId !== null) {
      return;
    }
    this.rafId = this.win.requestAnimationFrame(() => {
      this.rafId = null;
      this.updateOverlayPosition();
    });
  }

  private updateOverlayPosition(): void {
    if (!this.activeField || !this.activeField.isConnected) {
      this.detachField();
      return;
    }

    this.shadowHost.ensureMounted(this.activeField);
    const rect = this.activeField.getBoundingClientRect();
    const coords = computeTriggerCoords(rect, this.win.innerWidth, this.win.innerHeight);
    if (!coords) {
      this.triggerButton.hide();
      this.tooltip.hide();
      this.shortcutHint.hide();
      this.popover.hide();
      this.hideIssueCard();
      this.underlineOverlay.clear();
      this.underlineOverlay.clearHighlights();
      return;
    }

    this.triggerButton.showAt(coords);
    this.popover.updatePosition(coords, this.win.innerWidth);
    this.shortcutHint.updatePosition(coords, this.win.innerWidth);
    this.renderActiveUnderlines(this.activeField, rect);
    this.renderActiveHighlights(this.activeField, rect);
    this.syncIssueCardPosition(coords);

    if (
      !this.hasSeenTooltip &&
      this.triggerButton.getState() === 'idle' &&
      this.issueCard.getMode() !== 'summary'
    ) {
      this.shortcutHint.hide();
      this.tooltip.show(coords, this.win.innerWidth);
      this.triggerButton.setDescribedBy(this.tooltip.element.id);
    } else {
      this.tooltip.hide();
      this.triggerButton.setDescribedBy(null);
    }
  }

  private canShowShortcutHintForField(field: EditableFieldElement): boolean {
    if (
      this.isDomainDisabled ||
      this.doc.hidden ||
      !this.hasSeenTooltip ||
      this.hasUsedShortcutInSession
    ) {
      return false;
    }
    return (
      !this.shortcutHintShownFields.has(field) &&
      this.triggerButton.isVisible() &&
      this.triggerButton.getState() === 'idle' &&
      !this.tooltip.isVisible() &&
      !this.popover.isVisible() &&
      !this.issueCard.isVisible()
    );
  }

  private maybeShowShortcutHintForActiveField(): void {
    const field = this.activeField;
    if (!field?.isConnected || !this.canShowShortcutHintForField(field)) {
      return;
    }
    const label = formatShortcutHint(this.correctionShortcut, this.customCorrectionShortcut);
    if (!label) {
      return;
    }
    const coords = computeTriggerCoords(
      field.getBoundingClientRect(),
      this.win.innerWidth,
      this.win.innerHeight
    );
    if (!coords) {
      return;
    }
    this.shortcutHintShownFields.add(field);
    this.shortcutHint.show(
      {
        label,
        isMouse: isMouseShortcutActive(this.correctionShortcut, this.customCorrectionShortcut),
      },
      coords,
      this.win.innerWidth,
      this.shortcutHintDurationMs
    );
  }

  private clearHoverHideTimer(): void {
    if (this.hoverHideTimer !== null) {
      clearTimeout(this.hoverHideTimer);
      this.hoverHideTimer = null;
    }
  }

  private scheduleHoverCardHide(): void {
    if (this.hoverHideTimer !== null || this.issueCard.getMode() !== 'hover') {
      return;
    }
    this.hoverHideTimer = setTimeout(() => {
      this.hoverHideTimer = null;
      if (!this.isPointerOverIssueCard && this.issueCard.getMode() === 'hover') {
        this.hideIssueCard();
      }
    }, HOVER_CARD_HIDE_DELAY_MS);
  }

  private stopSummaryKeepalive(): void {
    if (this.summaryKeepaliveTimer !== null) {
      clearInterval(this.summaryKeepaliveTimer);
      this.summaryKeepaliveTimer = null;
    }
  }

  private startSummaryKeepalive(): void {
    if (this.summaryKeepaliveTimer !== null) {
      return;
    }
    this.summaryKeepaliveTimer = setInterval(() => {
      if (this.issueCard.getMode() !== 'summary' || !this.activeField?.isConnected) {
        this.stopSummaryKeepalive();
        return;
      }
      this.lastWarmupAtMs = Date.now();
      void this.warmupRequester();
    }, SUMMARY_CARD_KEEPALIVE_INTERVAL_MS);
  }

  private hideIssueCard(): void {
    this.stopSummaryKeepalive();
    this.clearHoverHideTimer();
    this.isPointerOverIssueCard = false;
    const wasSummary = this.issueCard.getMode() === 'summary';
    this.issueCard.hide();
    this.triggerButton.setExpanded(false);
    if (wasSummary && this.activeField?.isConnected) {
      this.schedulePositionUpdate();
    }
  }

  private syncIssueCardPosition(coords: {
    readonly left: number;
    readonly top: number;
    readonly size: number;
  }): void {
    const mode = this.issueCard.getMode();
    if (mode === 'summary') {
      this.issueCard.updateSummaryPosition(coords, this.win.innerWidth, this.win.innerHeight);
      return;
    }
    if (mode === 'hover') {
      const idx = this.issueCard.getHoveredIssueIndex();
      const anchorRect = idx !== null ? this.underlineOverlay.getIssueAnchorRect(idx) : null;
      if (anchorRect) {
        this.issueCard.updateHoverPosition(anchorRect, this.win.innerWidth, this.win.innerHeight);
      } else {
        this.hideIssueCard();
      }
    }
  }

  private formatHoverFooterHint(): string {
    const shortcutLabel = formatShortcutHint(
      this.correctionShortcut,
      this.customCorrectionShortcut
    );
    if (!shortcutLabel) {
      return 'Dê dois cliques no ícone para corrigir';
    }
    const verb = isMouseShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)
      ? 'use'
      : 'aperte';
    return `Dê dois cliques no ícone ou ${verb} ${shortcutLabel} para corrigir`;
  }

  private formatSummaryApplyHint(): string {
    const shortcutLabel = formatShortcutHint(
      this.correctionShortcut,
      this.customCorrectionShortcut
    );
    if (!shortcutLabel) {
      return 'Dê dois cliques no ícone para aplicar as correções';
    }
    const verb = isMouseShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)
      ? 'use'
      : 'aperte';
    return `Dê dois cliques no ícone ou ${verb} ${shortcutLabel} para aplicar as correções`;
  }

  private refreshOpenIssueCard(field: EditableFieldElement): void {
    const mode = this.issueCard.getMode();
    if (mode === 'summary') {
      this.renderSummaryCard(field);
      return;
    }
    if (mode === 'hover') {
      const idx = this.issueCard.getHoveredIssueIndex();
      const issue = idx !== null ? this.currentIssues[idx] : undefined;
      const anchorRect = idx !== null ? this.underlineOverlay.getIssueAnchorRect(idx) : null;
      if (idx !== null && issue && anchorRect) {
        this.issueCard.showHover(
          {
            issueIndex: idx,
            item: buildIssuePreviewItem(this.lastSpellcheckedText, issue),
            theme: this.underlineOverlay.getTheme(),
            footerHint: this.formatHoverFooterHint(),
          },
          anchorRect,
          this.win.innerWidth,
          this.win.innerHeight
        );
      } else {
        this.hideIssueCard();
      }
    }
  }

  private canInspectHoverIssues(): boolean {
    return (
      Boolean(this.activeField?.isConnected) &&
      this.currentIssues.length > 0 &&
      this.triggerButton.getState() !== 'loading'
    );
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (this.issueCard.getMode() === 'summary' || this.isPointerOverIssueCard) {
      return;
    }
    if (!this.canInspectHoverIssues()) {
      if (this.issueCard.getMode() === 'hover') {
        this.hideIssueCard();
      }
      return;
    }

    const hit = this.underlineOverlay.hitTestIssueAtPoint(event.clientX, event.clientY);
    if (!hit) {
      this.scheduleHoverCardHide();
      return;
    }

    this.clearHoverHideTimer();
    if (
      this.issueCard.getMode() === 'hover' &&
      this.issueCard.getHoveredIssueIndex() === hit.issueIndex
    ) {
      return;
    }
    this.shortcutHint.hide();
    this.issueCard.showHover(
      {
        issueIndex: hit.issueIndex,
        item: buildIssuePreviewItem(this.lastSpellcheckedText, hit.issue),
        theme: this.underlineOverlay.getTheme(),
        footerHint: this.formatHoverFooterHint(),
      },
      hit.rect,
      this.win.innerWidth,
      this.win.innerHeight
    );
  };

  private readonly handleOutsidePointerDown = (event: Event): void => {
    if (this.issueCard.getMode() !== 'summary') {
      return;
    }
    if (this.isInsideOwnUi(resolveEventTarget(event))) {
      return;
    }
    this.hideIssueCard();
  };

  private shouldPassThroughTabShortcut(field: EditableFieldElement): boolean {
    if (!isTabShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)) {
      return false;
    }
    if (this.triggerButton.getState() === 'loading') {
      return false;
    }
    if (this.triggerButton.isVerifiedClean()) {
      return true;
    }
    return readNormalizedFieldText(field).trim().length === 0;
  }

  private isShortcutEligibleForEvent(event: KeyboardEvent): boolean {
    if (
      this.isDomainDisabled ||
      !this.activeField?.isConnected ||
      !this.triggerButton.isVisible()
    ) {
      return false;
    }
    if (!matchesCorrectionShortcut(event, this.correctionShortcut, this.customCorrectionShortcut)) {
      return false;
    }
    const target = resolveEventTarget(event);
    if (!this.isTargetInsideActiveField(target) && !this.isInsideOwnUi(target)) {
      return false;
    }
    return !this.shouldPassThroughTabShortcut(this.activeField);
  }

  private triggerRevisionFromShortcut(): void {
    if (this.triggerButton.getState() === 'loading') {
      return;
    }
    const now = Date.now();
    if (now - this.lastShortcutTriggeredAtMs < DOUBLE_CLICK_DEBOUNCE_MS) {
      return;
    }
    this.lastShortcutTriggeredAtMs = now;
    this.hasUsedShortcutInSession = true;
    this.shortcutHint.hide();
    void this.handleTriggerDoubleClick();
  }

  private tryHandleCorrectionShortcut(event: KeyboardEvent): boolean {
    if (!this.isShortcutEligibleForEvent(event)) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) {
      this.triggerRevisionFromShortcut();
    }
    return true;
  }

  private isMouseShortcutTargetAllowed(event: MouseEvent): boolean {
    const target = resolveEventTarget(event);
    const isPlainRightClick =
      event.button === 2 && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.button !== 0 && !isPlainRightClick) {
      return true;
    }
    return this.isTargetInsideActiveField(target) || this.isInsideOwnUi(target);
  }

  private isMouseShortcutEligible(event: MouseEvent): boolean {
    if (!isMouseShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)) {
      return false;
    }
    if (
      this.isDomainDisabled ||
      !this.activeField?.isConnected ||
      !this.triggerButton.isVisible()
    ) {
      return false;
    }
    if (
      !matchesMouseCorrectionShortcut(event, this.correctionShortcut, this.customCorrectionShortcut)
    ) {
      return false;
    }
    return this.isMouseShortcutTargetAllowed(event);
  }

  private readonly handleDocumentMouseDown = (event: MouseEvent): void => {
    if (!this.isMouseShortcutEligible(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.suppressedMouseButton = event.button;
    this.suppressMouseUntilMs = Date.now() + MOUSE_SUPPRESSION_WINDOW_MS;
    this.triggerRevisionFromShortcut();
  };

  private readonly handleSuppressedMouseFollowup = (event: MouseEvent): void => {
    if (this.suppressedMouseButton === null) {
      return;
    }
    if (Date.now() > this.suppressMouseUntilMs) {
      this.suppressedMouseButton = null;
      return;
    }
    if (event.type === 'contextmenu' || event.button === this.suppressedMouseButton) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.shortcutHint.hide();
      if (this.issueCard.isVisible()) {
        this.hideIssueCard();
        return;
      }
    }
    if (!this.activeField && !this.isDomainDisabled) {
      this.syncActiveElement();
    }
    this.tryHandleCorrectionShortcut(event);
  };

  private isAiPreviewPendingOrInFlight(): boolean {
    return this.isAiPreviewInFlight || this.aiPreviewTimer !== null;
  }

  private resolveSummaryEmptyMessage(fieldText: string): string {
    if (fieldText.trim().length === 0) {
      return 'Digite um texto para visualizar o que será corrigido.';
    }
    if (this.isAiPreviewPendingOrInFlight() || this.isActivelyCheckingErrors()) {
      return 'Analisando texto para identificar o que será corrigido...';
    }
    if (this.triggerButton.isVerifiedClean()) {
      return 'Nenhum erro encontrado neste texto.';
    }
    if (!this.realtimeSpellcheckEnabled) {
      return 'A verificação em tempo real está desativada. Dê dois cliques no ícone para revisar.';
    }
    if (this.aiPreviewedContentVersion === this.fieldContentVersion) {
      return 'Nenhum erro encontrado neste texto.';
    }
    return 'Nenhum erro local encontrado. Dê dois cliques no ícone para revisão completa.';
  }

  private resolveSummaryNotice(
    itemCount: number,
    isAnalyzing: boolean
  ): { readonly text: string; readonly variant: IssueNoticeVariant } | null {
    if (!this.canRunAiPreview() || this.aiPreviewedContentVersion === this.fieldContentVersion) {
      return null;
    }
    if (this.aiPreviewSkipReason === 'rate_limited' && !isAnalyzing) {
      return {
        text: 'Pré-análise por IA em pausa temporária (limite de requisições). Exibindo apenas verificações locais — dê dois cliques para revisão completa.',
        variant: 'warning',
      };
    }
    if (this.aiPreviewSkipReason === 'transient_error' && !isAnalyzing) {
      return {
        text: 'Pré-análise por IA indisponível temporariamente. Exibindo apenas verificações locais — clique novamente ou dê dois cliques para revisão completa.',
        variant: 'warning',
      };
    }
    if (this.aiPreviewSkipReason === 'unavailable') {
      return {
        text: 'Pré-análise por IA indisponível no momento. Verifique sua chave de API ou modelo nas configurações.',
        variant: 'warning',
      };
    }
    if (isAnalyzing && itemCount > 0) {
      return {
        text: 'Pré-análise por IA em andamento — outros ajustes de pontuação, crase ou concordância podem aparecer.',
        variant: 'info',
      };
    }
    return null;
  }

  private renderSummaryCard(field: EditableFieldElement): void {
    const coords = computeTriggerCoords(
      field.getBoundingClientRect(),
      this.win.innerWidth,
      this.win.innerHeight
    );
    if (!coords) {
      this.hideIssueCard();
      return;
    }
    const sourceText =
      this.lastSpellcheckedText.length > 0
        ? this.lastSpellcheckedText
        : captureFieldSnapshot(field).fullText;
    const items = this.currentIssues.map((span) => buildIssuePreviewItem(sourceText, span));
    const isAnalyzing = this.isAiPreviewPendingOrInFlight() || this.isActivelyCheckingErrors();
    const notice = this.resolveSummaryNotice(items.length, isAnalyzing);
    const footerHint =
      items.length > 0
        ? isAnalyzing
          ? 'Verificando pontuação e concordância com IA...'
          : this.formatSummaryApplyHint()
        : undefined;

    this.tooltip.hide();
    this.shortcutHint.hide();
    this.triggerButton.setDescribedBy(null);
    this.issueCard.showSummary(
      {
        items,
        isAnalyzing,
        isClean: this.triggerButton.isVerifiedClean(),
        emptyMessage: this.resolveSummaryEmptyMessage(sourceText),
        openEditorLabel:
          sourceText.trim().length > 0 ? 'Expandir no Editor' : 'Abrir Editor de Texto',
        ...(notice ? { notice: notice.text, noticeVariant: notice.variant } : {}),
        ...(footerHint !== undefined ? { footerHint } : {}),
        theme: this.underlineOverlay.getTheme(),
      },
      coords,
      this.win.innerWidth,
      this.win.innerHeight
    );
    this.triggerButton.setExpanded(true);
    this.startSummaryKeepalive();
  }

  private canForceTransientRetryOnClick(): boolean {
    return (
      this.canRunAiPreview() &&
      this.aiPreviewedContentVersion !== this.fieldContentVersion &&
      !this.isAiPreviewInFlight &&
      this.triggerButton.getState() === 'idle' &&
      (this.lastPreviewBackoffWasTransient || this.aiPreviewSkipReason === 'transient_error')
    );
  }

  private handleTriggerSingleClick(): void {
    const field = this.activeField;
    if (!field?.isConnected || this.triggerButton.getState() === 'loading') {
      return;
    }
    if (this.issueCard.getMode() === 'summary') {
      this.hideIssueCard();
      return;
    }
    this.popover.hide();
    if (this.shouldStartPreviewOnHover(Date.now())) {
      this.scheduleAiPreview(field, 0);
    } else if (this.canForceTransientRetryOnClick()) {
      this.aiPreviewBackoffUntilMs = 0;
      this.lastPreviewBackoffWasTransient = false;
      this.scheduleAiPreview(field, 0);
    }
    this.renderSummaryCard(field);
  }

  private isStillActiveField(field: EditableFieldElement): boolean {
    return this.activeField === field && field.isConnected;
  }

  private shouldStartPreviewOnHover(now: number): boolean {
    return (
      this.canRunAiPreview() &&
      this.aiPreviewedContentVersion !== this.fieldContentVersion &&
      !this.isAiPreviewInFlight &&
      this.triggerButton.getState() === 'idle' &&
      now >= this.aiPreviewBackoffUntilMs
    );
  }

  private handleTriggerWarmup(): void {
    const field = this.activeField;
    if (this.isDomainDisabled || !field?.isConnected) {
      return;
    }
    const now = Date.now();
    if (now - this.lastWarmupAtMs >= WARMUP_THROTTLE_MS) {
      this.lastWarmupAtMs = now;
      void this.warmupRequester();
    }
    if (this.shouldStartPreviewOnHover(now)) {
      this.scheduleAiPreview(field, 0);
    }
  }

  private async handleTriggerDoubleClick(): Promise<void> {
    const field = this.activeField;
    if (!field || !field.isConnected) {
      return;
    }

    void this.markTooltipSeen();
    this.shortcutHint.hide();
    this.hideIssueCard();
    this.clearSpellcheckTimers();
    this.spellcheckSeq += 1;
    this.isSpellcheckInFlight = false;
    this.aiPreviewSeq += 1;
    this.isAiPreviewInFlight = false;
    this.triggerButton.setAnalyzing(false);
    const coords = computeTriggerCoords(
      field.getBoundingClientRect(),
      this.win.innerWidth,
      this.win.innerHeight
    );
    if (!coords) {
      return;
    }

    this.triggerButton.setState('loading');
    this.popover.showLoading(coords, this.win.innerWidth);

    const outcome = await this.onRevisionRequested(field);
    if (!this.isStillActiveField(field)) {
      return;
    }

    const refreshedCoords =
      computeTriggerCoords(
        field.getBoundingClientRect(),
        this.win.innerWidth,
        this.win.innerHeight
      ) ?? coords;

    if (outcome.ok) {
      this.applyRevisionSuccessUi(field, outcome, refreshedCoords);
      return;
    }

    this.triggerButton.setVerifiedClean(false);
    this.triggerButton.setState('error');
    this.popover.showError(outcome.error, refreshedCoords, this.win.innerWidth);
  }

  private recordCleanRevisionCache(field: EditableFieldElement, outcome: RevisionOutcome): boolean {
    const resolvedFullText = outcome.appliedFullText ?? this.lastObservedFieldText;
    const normalizedApplied = normalizeComparableText(resolvedFullText);
    const isClean =
      !outcome.wasPartialSelection &&
      (normalizedApplied.trim().length > 0 || outcome.correctionCount > 0);
    if (!outcome.wasPartialSelection && outcome.appliedFullText !== undefined) {
      this.lastAiPreviewedText = normalizedApplied;
      this.aiPreviewedContentVersion = this.fieldContentVersion;
      this.aiPreviewSkipReason = null;
      this.storeFieldAiCacheEntry(field, {
        textFingerprint: computeTextFingerprint(normalizedApplied),
        issues: [],
        correctedText: normalizedApplied,
        verifiedClean: isClean,
      });
    }
    return isClean;
  }

  private applyRevisionSuccessUi(
    field: EditableFieldElement,
    outcome: RevisionOutcome,
    coords: { readonly left: number; readonly top: number; readonly size: number }
  ): void {
    this.fieldContentVersion += 1;
    this.lastObservedFieldText = readNormalizedFieldText(field);
    this.clearSpellcheckState();
    const isCleanAfterRevision = this.recordCleanRevisionCache(field, outcome);
    this.triggerButton.setState('success');
    this.triggerButton.setVerifiedClean(isCleanAfterRevision);
    this.popover.showSuccess(outcome.correctionCount, outcome.canUndo, coords, this.win.innerWidth);
    if (
      outcome.correctedSpans &&
      outcome.correctedSpans.length > 0 &&
      outcome.appliedFullText !== undefined
    ) {
      this.showCorrectionHighlights(field, outcome.appliedFullText, outcome.correctedSpans);
    }
    if (outcome.wasPartialSelection && this.realtimeSpellcheckEnabled) {
      this.scheduleSpellcheck(field, 0);
      this.scheduleAiPreview(field, this.aiPreviewFocusDelayMs);
    }
    if (!this.hasLoadedPublicConfig || !this.hasConsentForActiveProvider) {
      void this.loadOnboardingState();
    }
    this.schedulePositionUpdate();
  }

  private async markTooltipSeen(): Promise<void> {
    if (this.hasSeenTooltip) {
      return;
    }
    this.hasSeenTooltip = true;
    this.tooltip.hide();
    this.triggerButton.setDescribedBy(null);
    try {
      const persistedViaWorker = await requestMarkOnboardingSeen();
      if (!persistedViaWorker) {
        await this.onboardingStorage.markTooltipSeen();
      }
    } catch {
      logSafe('warn', { event: 'onboarding_storage_write_failed' });
    }
  }

  private destroy(): void {
    if (this.rafId !== null) {
      this.win.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.cancelDeferredFocusSync();
    this.stopSummaryKeepalive();
    this.clearSpellcheckTimers();
    this.clearCorrectionHighlights();
    this.clearHoverHideTimer();
    this.resizeObserver?.disconnect();
    this.contentMutationObserver?.disconnect();
    this.doc.removeEventListener('focusin', this.handleFocusIn, true);
    this.doc.removeEventListener('focusout', this.handleFocusOut, true);
    this.doc.removeEventListener('input', this.handleUserInput, true);
    this.doc.removeEventListener('click', this.handleDocumentClick, true);
    this.doc.removeEventListener('mousemove', this.handleMouseMove);
    this.doc.removeEventListener('pointerdown', this.handleOutsidePointerDown, true);
    this.doc.removeEventListener('mousedown', this.handleDocumentMouseDown, true);
    this.doc.removeEventListener('mouseup', this.handleSuppressedMouseFollowup, true);
    this.doc.removeEventListener('auxclick', this.handleSuppressedMouseFollowup, true);
    this.doc.removeEventListener('contextmenu', this.handleSuppressedMouseFollowup, true);
    this.doc.removeEventListener('keydown', this.handleKeyDown, true);
    this.shortcutHint.hide();
    this.doc.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.win.removeEventListener('focus', this.handleWindowFocus);
    this.win.removeEventListener('scroll', this.handleViewportChange, true);
    this.win.removeEventListener('resize', this.handleViewportChange);
    getChromeStorageOnChanged()?.removeListener(this.handleStorageChanged);
    this.detachUiShield?.();
    this.detachUiShield = null;
    this.stopWatchingSystemTheme?.();
    this.stopWatchingSystemTheme = null;
    this.shadowHost.destroy();
  }
}

export function initializeContentScript(options: ContentScriptOptions = {}): () => void {
  const controller = new FieldUiController(options);
  return controller.start();
}
