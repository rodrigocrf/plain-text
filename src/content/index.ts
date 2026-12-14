import { createRevisionError, type Result, type RevisionError } from '@/core/errors/app-error';
import { detectSensitiveContent } from '@/core/security/sensitive-content';
import {
  computeCorrectedSpansFromDiff,
  computeErrorSpansFromDiff,
} from '@/core/text/text-diff-hunks';
import {
  CORRECTION_HIGHLIGHT_DURATION_MS,
  MAX_TEXT_LENGTH_CHARS,
  REALTIME_AI_PREVIEW_DEBOUNCE_MS,
  REALTIME_AI_PREVIEW_FOCUS_DELAY_MS,
  REALTIME_AI_PREVIEW_MIN_CHARS,
  REALTIME_SPELLCHECK_DEBOUNCE_MS,
  WARMUP_THROTTLE_MS,
  type ColorVisionProfile,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import type { SpellcheckWordSpan } from '@/shared/messages';
import { detectEligibleField, type EditableFieldElement } from '@/content/field-detector';
import {
  captureFieldSnapshot,
  hasFieldChangedSinceSnapshot,
  isFormTextControl,
} from '@/content/field-snapshot';
import {
  requestAiPreview,
  requestMarkOnboardingSeen,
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
import { ShadowHost } from '@/content/ui/shadow-host';
import { StatusPopover } from '@/content/ui/status-popover';
import { OnboardingTooltip } from '@/content/ui/tooltip';
import { computeTriggerCoords, TriggerButton } from '@/content/ui/trigger-button';
import { UnderlineOverlay } from '@/content/ui/underline-overlay';

const ONBOARDING_STORAGE_KEY = 'hasSeenOnboardingTooltip';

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
  readonly initialRealtimeSpellcheckEnabled?: boolean;
  readonly initialRealtimeAiPreviewEnabled?: boolean;
  readonly initialHasConsent?: boolean;
  readonly aiPreviewDebounceMs?: number;
  readonly aiPreviewFocusDelayMs?: number;
  readonly highlightDurationMs?: number;
  readonly onRevisionRequested?: RevisionTriggerHandler;
  readonly onUndoRequested?: (field: EditableFieldElement) => void;
  readonly onOpenOptionsRequested?: () => void;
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
  const errorSpansBeforeApply = computeErrorSpansFromDiff(originalFullText, appliedFullText);
  const correctedSpans = computeCorrectedSpansFromDiff(originalFullText, appliedFullText);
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

async function runDefaultRevisionFlow(
  field: EditableFieldElement,
  undoManager: UndoManager,
  revisionFetcher: TextRevisionFetcher,
  withApplyGuard: <T>(fn: () => Promise<T>) => Promise<T>
): Promise<RevisionOutcome | RevisionFailure> {
  const snapshot = captureFieldSnapshot(field);
  const precheck = validateRevisionTargetText(snapshot.targetText);
  if (precheck) {
    return precheck;
  }

  const response = await revisionFetcher(snapshot.targetText);
  if (!response.ok) {
    return { ok: false, error: response.error };
  }
  if (hasFieldChangedSinceSnapshot(field, snapshot)) {
    return { ok: false, error: createRevisionError('CONCURRENT_EDIT_CONFLICT', false) };
  }
  if (response.value.correctedText === snapshot.targetText) {
    return {
      ok: true,
      correctionCount: 0,
      canUndo: false,
      appliedFullText: snapshot.fullText,
      wasPartialSelection: snapshot.hasSelection,
    };
  }

  undoManager.captureBeforeApply(field, snapshot);
  const applied = await withApplyGuard(() =>
    applyFieldReplacement(field, snapshot, response.value.correctedText)
  );
  if (!applied.ok) {
    undoManager.clear(field);
    return { ok: false, error: applied.error };
  }
  const appliedFullText = captureFieldSnapshot(field).fullText;
  return buildAppliedRevisionOutcome(
    snapshot.fullText,
    appliedFullText,
    response.value.correctionCount,
    snapshot.hasSelection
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
    if (a[i]?.start !== b[i]?.start || a[i]?.end !== b[i]?.end) {
      return false;
    }
  }
  return true;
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
  readonly aiPreviewFocusDelayMs: number;
  readonly initialColorVisionProfile: ColorVisionProfile;
}

function resolveRuntimePreferences(options: ContentScriptOptions): {
  readonly highlightDurationMs: number;
  readonly initialRealtimeSpellcheckEnabled: boolean;
  readonly initialRealtimeAiPreviewEnabled: boolean;
  readonly initialHasConsent: boolean;
  readonly aiPreviewDebounceMs: number;
  readonly aiPreviewFocusDelayMs: number;
  readonly initialColorVisionProfile: ColorVisionProfile;
} {
  return {
    highlightDurationMs: options.highlightDurationMs ?? CORRECTION_HIGHLIGHT_DURATION_MS,
    initialRealtimeSpellcheckEnabled: options.initialRealtimeSpellcheckEnabled ?? true,
    initialRealtimeAiPreviewEnabled: options.initialRealtimeAiPreviewEnabled ?? true,
    initialHasConsent: options.initialHasConsent ?? false,
    aiPreviewDebounceMs: options.aiPreviewDebounceMs ?? REALTIME_AI_PREVIEW_DEBOUNCE_MS,
    aiPreviewFocusDelayMs: options.aiPreviewFocusDelayMs ?? REALTIME_AI_PREVIEW_FOCUS_DELAY_MS,
    initialColorVisionProfile: options.initialColorVisionProfile ?? 'default',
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
  private readonly spellcheckFetcher: SpellcheckFetcher;
  private readonly aiPreviewFetcher: AiPreviewFetcher;
  private readonly warmupRequester: WarmupRequester;
  private readonly highlightDurationMs: number;
  private readonly aiPreviewDebounceMs: number;
  private readonly aiPreviewFocusDelayMs: number;
  private readonly onRevisionRequested: RevisionTriggerHandler;
  private readonly onUndoRequested: (field: EditableFieldElement) => void;
  private readonly shadowHost: ShadowHost;
  private readonly underlineOverlay: UnderlineOverlay;
  private readonly triggerButton: TriggerButton;
  private readonly tooltip: OnboardingTooltip;
  private readonly popover: StatusPopover;
  private readonly resizeObserver: ResizeObserver | null;

  private activeField: EditableFieldElement | null = null;
  private hasSeenTooltip = false;
  private isDomainDisabled = false;
  private hasConsentForActiveProvider: boolean;
  private realtimeSpellcheckEnabled: boolean;
  private realtimeAiPreviewEnabled: boolean;
  private colorVisionProfile: ColorVisionProfile;
  private isApplyingChange = false;
  private lastWarmupAtMs = 0;
  private fieldContentVersion = 0;
  private spellcheckedContentVersion = -1;
  private aiPreviewedContentVersion = -1;
  private highlightContentVersion = -1;
  private rafId: number | null = null;
  private spellcheckTimer: ReturnType<typeof setTimeout> | null = null;
  private aiPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  private spellcheckSeq = 0;
  private aiPreviewSeq = 0;
  private aiPreviewBackoffUntilMs = 0;
  private lastSpellcheckedText = '';
  private lastAiPreviewedText = '';
  private currentIssues: readonly SpellcheckWordSpan[] = [];
  private highlightFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private highlightClearTimer: ReturnType<typeof setTimeout> | null = null;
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
    this.aiPreviewDebounceMs = cfg.aiPreviewDebounceMs;
    this.aiPreviewFocusDelayMs = cfg.aiPreviewFocusDelayMs;
    this.realtimeSpellcheckEnabled = cfg.initialRealtimeSpellcheckEnabled;
    this.realtimeAiPreviewEnabled = cfg.initialRealtimeAiPreviewEnabled;
    this.hasConsentForActiveProvider = cfg.initialHasConsent;
    this.colorVisionProfile = cfg.initialColorVisionProfile;

    this.onRevisionRequested = this.resolveRevisionHandler(options);
    this.onUndoRequested = this.resolveUndoHandler(options);

    const ui = this.mountShadowUi(options);
    this.shadowHost = ui.shadowHost;
    this.underlineOverlay = ui.underlineOverlay;
    this.triggerButton = ui.triggerButton;
    this.tooltip = ui.tooltip;
    this.popover = ui.popover;
    this.resizeObserver = this.createResizeObserver();
  }

  private mountShadowUi(options: ContentScriptOptions): {
    readonly shadowHost: ShadowHost;
    readonly underlineOverlay: UnderlineOverlay;
    readonly triggerButton: TriggerButton;
    readonly tooltip: OnboardingTooltip;
    readonly popover: StatusPopover;
  } {
    const shadowHost = new ShadowHost({
      doc: this.doc,
      shadowMode: options.shadowMode ?? resolveDefaultShadowMode(),
    });
    const underlineOverlay = new UnderlineOverlay(shadowHost.container, this.doc, this.win);
    underlineOverlay.setColorVisionProfile(this.colorVisionProfile);
    const triggerButton = new TriggerButton(
      shadowHost.container,
      () => {
        void this.handleTriggerDoubleClick();
      },
      this.doc,
      () => {
        this.handleTriggerWarmup();
      }
    );
    const tooltip = new OnboardingTooltip(shadowHost.container, this.doc);
    const popover = this.createPopover(
      shadowHost.container,
      options.onOpenOptionsRequested ??
        (() => {
          void requestOpenOptions();
        })
    );
    return { shadowHost, underlineOverlay, triggerButton, tooltip, popover };
  }

  private resolveRevisionHandler(options: ContentScriptOptions): RevisionTriggerHandler {
    if (options.onRevisionRequested) {
      return options.onRevisionRequested;
    }
    const fetcher = options.revisionFetcher ?? requestTextRevision;
    return (field) =>
      runDefaultRevisionFlow(field, this.undoManager, fetcher, (fn) => this.runWithApplyGuard(fn));
  }

  private resolveUndoHandler(options: ContentScriptOptions): (field: EditableFieldElement) => void {
    if (options.onUndoRequested) {
      return options.onUndoRequested;
    }
    return (field) => {
      void this.runWithApplyGuard(() => this.undoManager.undo(field)).then(() => {
        if (this.isStillActiveField(field)) {
          this.fieldContentVersion += 1;
          this.lastAiPreviewedText = '';
          this.aiPreviewedContentVersion = -1;
          this.clearCorrectionHighlights();
          this.schedulePositionUpdate();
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
            this.triggerButton.setState('idle');
          }
        },
        onOpenOptions: onOpenOptionsRequested,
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

  public start(): () => void {
    void this.loadOnboardingState();
    this.doc.addEventListener('focusin', this.handleFocusIn, true);
    this.doc.addEventListener('focusout', this.handleFocusOut, true);
    this.doc.addEventListener('input', this.handleUserInput, true);
    this.win.addEventListener('scroll', this.handleViewportChange, {
      capture: true,
      passive: true,
    });
    this.win.addEventListener('resize', this.handleViewportChange, { passive: true });
    getChromeStorageOnChanged()?.addListener(this.handleStorageChanged);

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
    if ('plainTextSettings' in changes || ONBOARDING_STORAGE_KEY in changes) {
      void this.loadOnboardingState();
    }
  };

  private async loadOnboardingState(): Promise<void> {
    try {
      const publicConfig = await requestPublicConfig();
      if (publicConfig) {
        this.isDomainDisabled = publicConfig.isDomainDisabled;
        this.hasSeenTooltip = publicConfig.hasSeenOnboardingTooltip;
        this.hasConsentForActiveProvider = publicConfig.hasConsentForActiveProvider;
        this.applySpellcheckPreferences(
          publicConfig.realtimeSpellcheckEnabled,
          publicConfig.realtimeAiPreviewEnabled,
          publicConfig.colorVisionProfile
        );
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
      }
    } catch {
      this.hasSeenTooltip = false;
      logSafe('warn', { event: 'onboarding_storage_read_failed' });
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

  private schedulePendingAiPreviewIfNeeded(field: EditableFieldElement): void {
    if (
      this.canRunAiPreview() &&
      this.aiPreviewedContentVersion !== this.fieldContentVersion &&
      this.triggerButton.getState() === 'idle'
    ) {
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
  }

  private readonly handleUserInput = (event: Event): void => {
    if (this.isApplyingChange || !this.activeField) {
      return;
    }
    if (event.target instanceof Node && this.activeField.contains(event.target)) {
      this.fieldContentVersion += 1;
      this.aiPreviewedContentVersion = -1;
      this.lastAiPreviewedText = '';
      if (this.triggerButton.getState() === 'success') {
        this.popover.hide();
        this.triggerButton.setState('idle');
      }
      this.clearCorrectionHighlights();
      this.schedulePositionUpdate();
      if (this.realtimeSpellcheckEnabled) {
        this.underlineOverlay.clear();
        this.scheduleSpellcheck(this.activeField, REALTIME_SPELLCHECK_DEBOUNCE_MS);
        this.scheduleAiPreview(this.activeField, this.aiPreviewDebounceMs);
      }
    }
  };

  private readonly handleFocusIn = (event: FocusEvent): void => {
    if (this.isDomainDisabled) {
      this.detachField();
      return;
    }

    const detected = detectEligibleField(event.target, {
      allowLocalhostHttp: this.allowLocalhostHttp,
    });

    if (!detected || !detected.eligibility.allowed) {
      this.detachField();
      return;
    }

    this.attachField(detected.element);
  };

  private readonly handleFocusOut = (event: FocusEvent): void => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && this.shadowHost.hostElement.contains(nextTarget)) {
      return;
    }
    if (nextTarget instanceof HTMLElement && this.activeField?.contains(nextTarget)) {
      return;
    }
    this.detachField();
  };

  private readonly handleViewportChange = (): void => {
    this.schedulePositionUpdate();
  };

  private attachField(field: EditableFieldElement): void {
    const fieldChanged = this.activeField !== field;
    if (fieldChanged) {
      this.resizeObserver?.disconnect();
      this.fieldContentVersion += 1;
      this.clearSpellcheckState();
      this.clearCorrectionHighlights();
      this.activeField = field;
      this.resizeObserver?.observe(field);
      this.triggerButton.resetDebounce();
      this.triggerButton.setState('idle');
      this.popover.hide();
    }
    this.updateOverlayPosition();
    if (fieldChanged && this.realtimeSpellcheckEnabled) {
      this.scheduleSpellcheck(field, 0);
      this.scheduleAiPreview(field, this.aiPreviewFocusDelayMs);
    }
  }

  private detachField(): void {
    this.resizeObserver?.disconnect();
    this.clearSpellcheckState();
    this.clearCorrectionHighlights();
    this.activeField = null;
    this.triggerButton.hide();
    this.triggerButton.setState('idle');
    this.triggerButton.setDescribedBy(null);
    this.tooltip.hide();
    this.popover.hide();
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
    this.aiPreviewedContentVersion = -1;
    this.lastAiPreviewedText = '';
    this.triggerButton.setAnalyzing(false);
  }

  private clearSpellcheckState(): void {
    this.clearSpellcheckTimers();
    this.spellcheckSeq += 1;
    this.aiPreviewSeq += 1;
    this.spellcheckedContentVersion = -1;
    this.aiPreviewedContentVersion = -1;
    this.lastSpellcheckedText = '';
    this.lastAiPreviewedText = '';
    this.currentIssues = [];
    this.triggerButton.setAnalyzing(false);
    this.underlineOverlay.clear();
    this.triggerButton.setIssueCount(0, this.underlineOverlay.getTheme());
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

  private scheduleAiPreview(field: EditableFieldElement, delayMs: number): void {
    if (this.aiPreviewTimer !== null) {
      clearTimeout(this.aiPreviewTimer);
      this.aiPreviewTimer = null;
    }
    this.aiPreviewSeq += 1;
    this.triggerButton.setAnalyzing(false);
    if (!this.canRunAiPreview()) {
      return;
    }
    const seq = this.aiPreviewSeq;
    const run = (): void => {
      this.aiPreviewTimer = null;
      void this.executeAiPreview(field, seq);
    };
    if (delayMs <= 0) {
      run();
      return;
    }
    this.aiPreviewTimer = setTimeout(run, delayMs);
  }

  private isTextSnapshotStillValid(
    field: EditableFieldElement,
    expectedVersion: number,
    expectedText: string
  ): boolean {
    return (
      this.fieldContentVersion === expectedVersion &&
      captureFieldSnapshot(field).fullText === expectedText
    );
  }

  private clearSpellcheckIssuesForText(text: string, version: number): void {
    this.currentIssues = [];
    this.lastSpellcheckedText = text;
    this.spellcheckedContentVersion = version;
    this.underlineOverlay.clear();
    this.triggerButton.setIssueCount(0, this.underlineOverlay.getTheme());
  }

  private isEligibleForOfflineSpellcheck(text: string): boolean {
    return (
      text.trim().length > 0 &&
      text.length <= MAX_TEXT_LENGTH_CHARS &&
      detectSensitiveContent(text).safe
    );
  }

  private async executeSpellcheck(field: EditableFieldElement, seq: number): Promise<void> {
    if (!this.isStillActiveField(field) || !this.realtimeSpellcheckEnabled) {
      return;
    }
    const startedVersion = this.fieldContentVersion;
    const text = captureFieldSnapshot(field).fullText;
    if (!this.isEligibleForOfflineSpellcheck(text)) {
      this.clearSpellcheckIssuesForText(text, startedVersion);
      return;
    }

    const issues = await this.spellcheckFetcher(text);
    if (
      seq !== this.spellcheckSeq ||
      !this.isStillActiveField(field) ||
      this.aiPreviewedContentVersion === startedVersion ||
      !this.isTextSnapshotStillValid(field, startedVersion, text)
    ) {
      return;
    }

    this.applyDetectedIssues(field, text, startedVersion, issues);
  }

  private isEligibleForAiPreviewText(text: string): boolean {
    if (text.trim().length < REALTIME_AI_PREVIEW_MIN_CHARS) {
      return false;
    }
    if (text.length > MAX_TEXT_LENGTH_CHARS || text === this.lastAiPreviewedText) {
      return false;
    }
    return detectSensitiveContent(text).safe;
  }

  private canStartAiPreviewNow(field: EditableFieldElement): boolean {
    return (
      this.isStillActiveField(field) &&
      this.canRunAiPreview() &&
      this.triggerButton.getState() !== 'loading' &&
      Date.now() >= this.aiPreviewBackoffUntilMs
    );
  }

  private recordPreviewBackoff(retryAfterMs: number | undefined): void {
    if (retryAfterMs !== undefined && retryAfterMs > 0) {
      this.aiPreviewBackoffUntilMs = Date.now() + retryAfterMs;
    }
  }

  private async executeAiPreview(field: EditableFieldElement, seq: number): Promise<void> {
    if (!this.canStartAiPreviewNow(field)) {
      return;
    }

    const startedVersion = this.fieldContentVersion;
    const text = captureFieldSnapshot(field).fullText;
    if (!this.isEligibleForAiPreviewText(text)) {
      return;
    }

    this.triggerButton.setAnalyzing(true);
    const result = await this.aiPreviewFetcher(text);
    if (seq !== this.aiPreviewSeq || !this.isStillActiveField(field)) {
      return;
    }
    this.triggerButton.setAnalyzing(false);

    if (result.source !== 'ai') {
      this.recordPreviewBackoff(result.retryAfterMs);
      return;
    }
    if (!this.isTextSnapshotStillValid(field, startedVersion, text)) {
      return;
    }

    this.lastAiPreviewedText = text;
    this.aiPreviewedContentVersion = startedVersion;
    this.applyDetectedIssues(field, text, startedVersion, result.issues);
  }

  private applyDetectedIssues(
    field: EditableFieldElement,
    text: string,
    version: number,
    issues: readonly SpellcheckWordSpan[]
  ): void {
    const unchanged =
      this.spellcheckedContentVersion === version &&
      this.lastSpellcheckedText === text &&
      areSpansEqual(this.currentIssues, issues);
    this.lastSpellcheckedText = text;
    this.spellcheckedContentVersion = version;
    if (unchanged) {
      return;
    }
    this.currentIssues = issues;
    this.renderActiveUnderlines(field);
    this.triggerButton.setIssueCount(issues.length, this.underlineOverlay.getTheme());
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

    const rect = this.activeField.getBoundingClientRect();
    const coords = computeTriggerCoords(rect, this.win.innerWidth, this.win.innerHeight);
    if (!coords) {
      this.triggerButton.hide();
      this.tooltip.hide();
      this.popover.hide();
      this.underlineOverlay.clear();
      this.underlineOverlay.clearHighlights();
      return;
    }

    this.triggerButton.showAt(coords);
    this.popover.updatePosition(coords, this.win.innerWidth);
    this.renderActiveUnderlines(this.activeField, rect);
    this.renderActiveHighlights(this.activeField, rect);

    if (!this.hasSeenTooltip && this.triggerButton.getState() === 'idle') {
      this.tooltip.show(coords, this.win.innerWidth);
      this.triggerButton.setDescribedBy(this.tooltip.element.id);
    } else {
      this.tooltip.hide();
      this.triggerButton.setDescribedBy(null);
    }
  }

  private isStillActiveField(field: EditableFieldElement): boolean {
    return this.activeField === field && field.isConnected;
  }

  private handleTriggerWarmup(): void {
    if (this.isDomainDisabled || !this.activeField?.isConnected) {
      return;
    }
    const now = Date.now();
    if (now - this.lastWarmupAtMs < WARMUP_THROTTLE_MS) {
      return;
    }
    this.lastWarmupAtMs = now;
    void this.warmupRequester();
  }

  private async handleTriggerDoubleClick(): Promise<void> {
    const field = this.activeField;
    if (!field || !field.isConnected) {
      return;
    }

    void this.markTooltipSeen();
    this.clearSpellcheckTimers();
    this.aiPreviewSeq += 1;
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

    this.triggerButton.setState('error');
    this.popover.showError(outcome.error, refreshedCoords, this.win.innerWidth);
  }

  private applyRevisionSuccessUi(
    field: EditableFieldElement,
    outcome: RevisionOutcome,
    coords: { readonly left: number; readonly top: number; readonly size: number }
  ): void {
    this.fieldContentVersion += 1;
    this.clearSpellcheckState();
    if (!outcome.wasPartialSelection && outcome.appliedFullText !== undefined) {
      this.lastAiPreviewedText = outcome.appliedFullText;
      this.aiPreviewedContentVersion = this.fieldContentVersion;
    }
    this.triggerButton.setState('success');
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
    this.clearSpellcheckTimers();
    this.clearCorrectionHighlights();
    this.resizeObserver?.disconnect();
    this.doc.removeEventListener('focusin', this.handleFocusIn, true);
    this.doc.removeEventListener('focusout', this.handleFocusOut, true);
    this.doc.removeEventListener('input', this.handleUserInput, true);
    this.win.removeEventListener('scroll', this.handleViewportChange, true);
    this.win.removeEventListener('resize', this.handleViewportChange);
    getChromeStorageOnChanged()?.removeListener(this.handleStorageChanged);
    this.shadowHost.destroy();
  }
}

export function initializeContentScript(options: ContentScriptOptions = {}): () => void {
  const controller = new FieldUiController(options);
  return controller.start();
}
