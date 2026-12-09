import { createRevisionError, type RevisionError } from '@/core/errors/app-error';
import { logSafe } from '@/shared/logger';
import { detectEligibleField, type EditableFieldElement } from '@/content/field-detector';
import {
  requestMarkOnboardingSeen,
  requestOpenOptions,
  requestPublicConfig,
} from '@/content/revision-client';
import { ShadowHost } from '@/content/ui/shadow-host';
import { StatusPopover } from '@/content/ui/status-popover';
import { OnboardingTooltip } from '@/content/ui/tooltip';
import { computeTriggerCoords, TriggerButton } from '@/content/ui/trigger-button';

const ONBOARDING_STORAGE_KEY = 'hasSeenOnboardingTooltip';

export interface OnboardingStorage {
  hasSeenTooltip(): Promise<boolean>;
  markTooltipSeen(): Promise<void>;
}

export interface RevisionOutcome {
  readonly ok: true;
  readonly correctionCount: number;
  readonly canUndo: boolean;
}

export interface RevisionFailure {
  readonly ok: false;
  readonly error: RevisionError;
}

export type RevisionTriggerHandler = (
  field: EditableFieldElement
) => Promise<RevisionOutcome | RevisionFailure>;

export interface ContentScriptOptions {
  readonly doc?: Document;
  readonly win?: Window;
  readonly shadowMode?: ShadowRootMode;
  readonly allowLocalhostHttp?: boolean;
  readonly onboardingStorage?: OnboardingStorage;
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

function defaultRevisionHandler(): Promise<RevisionOutcome | RevisionFailure> {
  return Promise.resolve({
    ok: false,
    error: createRevisionError('CONSENT_REQUIRED', false),
  });
}

function resolveDefaultShadowMode(): ShadowRootMode {
  return import.meta.env.MODE === 'e2e' ? 'open' : 'closed';
}

function resolveDefaultAllowLocalhost(): boolean {
  return import.meta.env.MODE === 'e2e';
}

class FieldUiController {
  private readonly doc: Document;
  private readonly win: Window;
  private readonly allowLocalhostHttp: boolean;
  private readonly onboardingStorage: OnboardingStorage;
  private readonly onRevisionRequested: RevisionTriggerHandler;
  private readonly onUndoRequested: ((field: EditableFieldElement) => void) | undefined;
  private readonly shadowHost: ShadowHost;
  private readonly triggerButton: TriggerButton;
  private readonly tooltip: OnboardingTooltip;
  private readonly popover: StatusPopover;
  private readonly resizeObserver: ResizeObserver | null;

  private activeField: EditableFieldElement | null = null;
  private hasSeenTooltip = false;
  private isDomainDisabled = false;
  private rafId: number | null = null;

  constructor(options: ContentScriptOptions) {
    this.doc = options.doc ?? document;
    this.win = options.win ?? window;
    this.allowLocalhostHttp = options.allowLocalhostHttp ?? resolveDefaultAllowLocalhost();
    this.onboardingStorage = options.onboardingStorage ?? createChromeOnboardingStorage();
    this.onRevisionRequested = options.onRevisionRequested ?? defaultRevisionHandler;
    this.onUndoRequested = options.onUndoRequested;

    this.shadowHost = new ShadowHost({
      doc: this.doc,
      shadowMode: options.shadowMode ?? resolveDefaultShadowMode(),
    });
    this.triggerButton = new TriggerButton(
      this.shadowHost.container,
      () => {
        void this.handleTriggerDoubleClick();
      },
      this.doc
    );
    this.tooltip = new OnboardingTooltip(this.shadowHost.container, this.doc);
    this.popover = this.createPopover(
      options.onOpenOptionsRequested ??
        (() => {
          void requestOpenOptions();
        })
    );
    this.resizeObserver = this.createResizeObserver();
  }

  private createPopover(onOpenOptionsRequested?: () => void): StatusPopover {
    return new StatusPopover(
      this.shadowHost.container,
      {
        onUndo: () => {
          if (this.activeField && this.onUndoRequested) {
            this.onUndoRequested(this.activeField);
            this.popover.hide();
            this.triggerButton.setState('idle');
          }
        },
        ...(onOpenOptionsRequested ? { onOpenOptions: onOpenOptionsRequested } : {}),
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
    this.win.addEventListener('scroll', this.handleViewportChange, true);
    this.win.addEventListener('resize', this.handleViewportChange, { passive: true });

    return () => {
      this.destroy();
    };
  }

  private async loadOnboardingState(): Promise<void> {
    try {
      const publicConfig = await requestPublicConfig();
      if (publicConfig) {
        this.isDomainDisabled = publicConfig.isDomainDisabled;
        this.hasSeenTooltip = publicConfig.hasSeenOnboardingTooltip;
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
    if (this.activeField !== field) {
      this.resizeObserver?.disconnect();
      this.activeField = field;
      this.resizeObserver?.observe(field);
      this.triggerButton.setState('idle');
      this.popover.hide();
    }
    this.updateOverlayPosition();
  }

  private detachField(): void {
    this.resizeObserver?.disconnect();
    this.activeField = null;
    this.triggerButton.hide();
    this.triggerButton.setState('idle');
    this.triggerButton.setDescribedBy(null);
    this.tooltip.hide();
    this.popover.hide();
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
      return;
    }

    this.triggerButton.showAt(coords);
    this.popover.updatePosition(coords, this.win.innerWidth);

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

  private async handleTriggerDoubleClick(): Promise<void> {
    const field = this.activeField;
    if (!field || !field.isConnected) {
      return;
    }

    await this.markTooltipSeen();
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
      this.triggerButton.setState('success');
      this.popover.showSuccess(
        outcome.correctionCount,
        outcome.canUndo,
        refreshedCoords,
        this.win.innerWidth
      );
      return;
    }

    this.triggerButton.setState('error');
    this.popover.showError(outcome.error, refreshedCoords, this.win.innerWidth);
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
    this.resizeObserver?.disconnect();
    this.doc.removeEventListener('focusin', this.handleFocusIn, true);
    this.doc.removeEventListener('focusout', this.handleFocusOut, true);
    this.win.removeEventListener('scroll', this.handleViewportChange, true);
    this.win.removeEventListener('resize', this.handleViewportChange);
    this.shadowHost.destroy();
  }
}

export function initializeContentScript(options: ContentScriptOptions = {}): () => void {
  const controller = new FieldUiController(options);
  return controller.start();
}
