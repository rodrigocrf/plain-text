import { createRevisionError, type Result, type RevisionError } from '@/core/errors/app-error';
import { detectSensitiveContent } from '@/core/security/sensitive-content';
import { computeCorrectedSpansFromDiff } from '@/core/text/text-diff-hunks';
import {
  CORRECTION_HIGHLIGHT_DURATION_MS,
  MAX_TEXT_LENGTH_CHARS,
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
  requestMarkOnboardingSeen,
  requestOpenOptions,
  requestPublicConfig,
  requestSpellcheck,
  requestTextRevision,
  requestWarmup,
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
export type WarmupRequester = () => Promise<boolean>;

export interface ContentScriptOptions {
  readonly doc?: Document;
  readonly win?: Window;
  readonly shadowMode?: ShadowRootMode;
  readonly allowLocalhostHttp?: boolean;
  readonly onboardingStorage?: OnboardingStorage;
  readonly revisionFetcher?: TextRevisionFetcher;
  readonly spellcheckFetcher?: SpellcheckFetcher;
  readonly warmupRequester?: WarmupRequester;
  readonly initialColorVisionProfile?: ColorVisionProfile;
  readonly initialRealtimeSpellcheckEnabled?: boolean;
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

async function runDefaultRevisionFlow(
  field: EditableFieldElement,
  undoManager: UndoManager,
  revisionFetcher: TextRevisionFetcher,
  withApplyGuard: <T>(fn: () => Promise<T>) => Promise<T>
): Promise<RevisionOutcome | RevisionFailure> {
  const snapshot = captureFieldSnapshot(field);
  if (snapshot.targetText.trim().length === 0) {
    return { ok: true, correctionCount: 0, canUndo: false };
  }
  if (snapshot.targetText.length > MAX_TEXT_LENGTH_CHARS) {
    return { ok: false, error: createRevisionError('TEXT_TOO_LONG', false) };
  }
  if (!detectSensitiveContent(snapshot.targetText).safe) {
    return { ok: false, error: createRevisionError('SENSITIVE_CONTENT_DETECTED', false) };
  }

  const response = await revisionFetcher(snapshot.targetText);
  if (!response.ok) {
    return { ok: false, error: response.error };
  }
  if (hasFieldChangedSinceSnapshot(field, snapshot)) {
    return { ok: false, error: createRevisionError('CONCURRENT_EDIT_CONFLICT', false) };
  }
  if (response.value.correctedText === snapshot.targetText) {
    return { ok: true, correctionCount: 0, canUndo: false };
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
  const correctedSpans = computeCorrectedSpansFromDiff(snapshot.fullText, appliedFullText);
  return {
    ok: true,
    correctionCount: Math.max(1, response.value.correctionCount),
    canUndo: true,
    correctedSpans,
    appliedFullText,
  };
}

interface ResolvedContentRuntimeConfig {
  readonly doc: Document;
  readonly win: Window;
  readonly allowLocalhostHttp: boolean;
  readonly onboardingStorage: OnboardingStorage;
  readonly spellcheckFetcher: SpellcheckFetcher;
  readonly warmupRequester: WarmupRequester;
  readonly highlightDurationMs: number;
  readonly initialRealtimeSpellcheckEnabled: boolean;
  readonly initialColorVisionProfile: ColorVisionProfile;
}

function resolveContentRuntimeConfig(options: ContentScriptOptions): ResolvedContentRuntimeConfig {
  return {
    doc: options.doc ?? document,
    win: options.win ?? window,
    allowLocalhostHttp: options.allowLocalhostHttp ?? resolveDefaultAllowLocalhost(),
    onboardingStorage: options.onboardingStorage ?? createChromeOnboardingStorage(),
    spellcheckFetcher: options.spellcheckFetcher ?? requestSpellcheck,
    warmupRequester: options.warmupRequester ?? requestWarmup,
    highlightDurationMs: options.highlightDurationMs ?? CORRECTION_HIGHLIGHT_DURATION_MS,
    initialRealtimeSpellcheckEnabled: options.initialRealtimeSpellcheckEnabled ?? true,
    initialColorVisionProfile: options.initialColorVisionProfile ?? 'default',
  };
}

class FieldUiController {
  private readonly doc: Document;
  private readonly win: Window;
  private readonly allowLocalhostHttp: boolean;
  private readonly onboardingStorage: OnboardingStorage;
  private readonly undoManager = new UndoManager();
  private readonly spellcheckFetcher: SpellcheckFetcher;
  private readonly warmupRequester: WarmupRequester;
  private readonly highlightDurationMs: number;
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
  private realtimeSpellcheckEnabled: boolean;
  private colorVisionProfile: ColorVisionProfile;
  private isApplyingChange = false;
  private lastWarmupAtMs = 0;
  private fieldContentVersion = 0;
  private spellcheckedContentVersion = -1;
  private highlightContentVersion = -1;
  private rafId: number | null = null;
  private spellcheckTimer: ReturnType<typeof setTimeout> | null = null;
  private spellcheckSeq = 0;
  private lastSpellcheckedText = '';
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
    this.warmupRequester = cfg.warmupRequester;
    this.highlightDurationMs = cfg.highlightDurationMs;
    this.realtimeSpellcheckEnabled = cfg.initialRealtimeSpellcheckEnabled;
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
          this.clearCorrectionHighlights();
          this.schedulePositionUpdate();
          this.scheduleSpellcheck(field, 0);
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
        this.applySpellcheckPreferences(
          publicConfig.realtimeSpellcheckEnabled,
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

  private applySpellcheckPreferences(enabled: boolean, profile: ColorVisionProfile): void {
    const needsRescan = !this.realtimeSpellcheckEnabled && enabled;
    this.realtimeSpellcheckEnabled = enabled;
    this.colorVisionProfile = profile;
    this.underlineOverlay.setColorVisionProfile(profile);

    if (this.activeField?.isConnected) {
      this.renderActiveHighlights(this.activeField);
    }
    if (!enabled) {
      this.clearSpellcheckState();
      return;
    }
    if (this.activeField?.isConnected) {
      this.refreshActiveFieldUnderlines(this.activeField, needsRescan);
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
      if (this.triggerButton.getState() === 'success') {
        this.popover.hide();
        this.triggerButton.setState('idle');
      }
      this.clearCorrectionHighlights();
      this.schedulePositionUpdate();
      if (this.realtimeSpellcheckEnabled) {
        this.underlineOverlay.clear();
        this.scheduleSpellcheck(this.activeField, REALTIME_SPELLCHECK_DEBOUNCE_MS);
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
  }

  private clearSpellcheckState(): void {
    this.clearSpellcheckTimers();
    this.spellcheckSeq += 1;
    this.spellcheckedContentVersion = -1;
    this.lastSpellcheckedText = '';
    this.currentIssues = [];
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
    this.clearSpellcheckTimers();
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

  private async executeSpellcheck(field: EditableFieldElement, seq: number): Promise<void> {
    if (!this.isStillActiveField(field) || !this.realtimeSpellcheckEnabled) {
      return;
    }
    const startedVersion = this.fieldContentVersion;
    const text = captureFieldSnapshot(field).fullText;
    if (
      text.trim().length === 0 ||
      text.length > MAX_TEXT_LENGTH_CHARS ||
      !detectSensitiveContent(text).safe
    ) {
      this.currentIssues = [];
      this.lastSpellcheckedText = text;
      this.spellcheckedContentVersion = startedVersion;
      this.underlineOverlay.clear();
      this.triggerButton.setIssueCount(0, this.underlineOverlay.getTheme());
      return;
    }

    const issues = await this.spellcheckFetcher(text);
    if (seq !== this.spellcheckSeq || !this.isStillActiveField(field)) {
      return;
    }
    if (
      this.fieldContentVersion !== startedVersion ||
      captureFieldSnapshot(field).fullText !== text
    ) {
      return;
    }

    this.lastSpellcheckedText = text;
    this.spellcheckedContentVersion = startedVersion;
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
    this.triggerButton.setState('success');
    this.popover.showSuccess(outcome.correctionCount, outcome.canUndo, coords, this.win.innerWidth);
    if (
      outcome.correctedSpans &&
      outcome.correctedSpans.length > 0 &&
      outcome.appliedFullText !== undefined
    ) {
      this.showCorrectionHighlights(field, outcome.appliedFullText, outcome.correctedSpans);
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
