import type { RevisionError } from '@/core/errors/app-error';
import { UNDO_TOAST_DURATION_MS } from '@/shared/constants';
import {
  formatCorrectionCountLabel,
  formatRevisionErrorMessage,
} from '@/content/ui/error-messages';
import type { AnchorCoords } from '@/content/ui/tooltip';

const POPOVER_HEIGHT_ESTIMATE_PX = 36;
const VIEWPORT_MARGIN_PX = 6;
const TRIGGER_GAP_PX = 6;

export interface StatusPopoverCallbacks {
  readonly onUndo?: () => void;
  readonly onOpenOptions?: () => void;
  readonly onOpenEditor?: () => void;
}

export class StatusPopover {
  public readonly element: HTMLDivElement;
  private readonly textEl: HTMLParagraphElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly optionsButton: HTMLButtonElement;
  private readonly editorButton: HTMLButtonElement;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAnchor: AnchorCoords | null = null;
  private lastViewportWidth = 1024;

  constructor(
    parent: HTMLElement,
    callbacks: StatusPopoverCallbacks = {},
    doc: Document = document
  ) {
    this.element = doc.createElement('div');
    this.element.className = 'pt-popover';
    this.element.setAttribute('role', 'status');
    this.element.setAttribute('aria-live', 'polite');
    this.element.hidden = true;

    this.textEl = doc.createElement('p');
    this.textEl.className = 'pt-popover-text';

    this.undoButton = this.createActionButton(doc, 'Desfazer', () => {
      callbacks.onUndo?.();
    });
    this.undoButton.setAttribute('data-action', 'undo');

    this.optionsButton = this.createActionButton(doc, 'Configurações', () => {
      callbacks.onOpenOptions?.();
    });
    this.optionsButton.setAttribute('data-action', 'options');

    this.editorButton = this.createActionButton(doc, 'Abrir no Editor', () => {
      callbacks.onOpenEditor?.();
    });
    this.editorButton.setAttribute('data-action', 'open-editor');

    this.element.appendChild(this.textEl);
    this.element.appendChild(this.undoButton);
    this.element.appendChild(this.optionsButton);
    this.element.appendChild(this.editorButton);
    parent.appendChild(this.element);
  }

  private createActionButton(doc: Document, label: string, onClick: () => void): HTMLButtonElement {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'pt-action-btn';
    btn.textContent = label;
    btn.hidden = true;
    btn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    btn.addEventListener('click', onClick);
    return btn;
  }

  public showLoading(anchor: AnchorCoords, viewportWidth: number): void {
    this.clearTimer();
    this.setContent('loading', 'Revisando texto...', false, false, false);
    this.reveal(anchor, viewportWidth);
  }

  public showSuccess(
    correctionCount: number,
    canUndo: boolean,
    anchor: AnchorCoords,
    viewportWidth: number
  ): void {
    this.clearTimer();
    this.setContent('success', formatCorrectionCountLabel(correctionCount), canUndo, false, false);
    this.reveal(anchor, viewportWidth);
    this.scheduleAutoHide(UNDO_TOAST_DURATION_MS);
  }

  public showError(error: RevisionError, anchor: AnchorCoords, viewportWidth: number): void {
    this.clearTimer();
    const formatted = formatRevisionErrorMessage(error);
    this.setContent(
      'error',
      formatted.text,
      false,
      formatted.showOptionsAction,
      formatted.showEditorAction === true
    );
    this.reveal(anchor, viewportWidth);
    this.scheduleAutoHide(UNDO_TOAST_DURATION_MS);
  }

  public updatePosition(anchor: AnchorCoords, viewportWidth: number): void {
    this.lastAnchor = anchor;
    this.lastViewportWidth = viewportWidth;
    if (this.element.hidden) {
      return;
    }
    const rightOffset = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - (anchor.left + anchor.size));
    const placeAbove =
      anchor.top > POPOVER_HEIGHT_ESTIMATE_PX + TRIGGER_GAP_PX + VIEWPORT_MARGIN_PX;
    const topPos = placeAbove
      ? anchor.top - POPOVER_HEIGHT_ESTIMATE_PX - TRIGGER_GAP_PX
      : anchor.top + anchor.size + TRIGGER_GAP_PX;

    this.element.style.right = `${String(Math.round(rightOffset))}px`;
    this.element.style.top = `${String(Math.round(topPos))}px`;
  }

  public hide(): void {
    this.clearTimer();
    this.element.hidden = true;
  }

  public isVisible(): boolean {
    return !this.element.hidden;
  }

  private setContent(
    variant: 'loading' | 'success' | 'error',
    text: string,
    showUndo: boolean,
    showOptions: boolean,
    showEditor: boolean
  ): void {
    this.element.setAttribute('data-variant', variant);
    this.textEl.textContent = text;
    this.undoButton.hidden = !showUndo;
    this.optionsButton.hidden = !showOptions;
    this.editorButton.hidden = !showEditor;
  }

  private reveal(anchor: AnchorCoords, viewportWidth: number): void {
    this.element.hidden = false;
    this.updatePosition(anchor, viewportWidth);
  }

  private scheduleAutoHide(delayMs: number): void {
    this.hideTimer = setTimeout(() => {
      this.element.hidden = true;
      this.hideTimer = null;
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  public getLastAnchor(): AnchorCoords | null {
    return this.lastAnchor;
  }

  public getLastViewportWidth(): number {
    return this.lastViewportWidth;
  }
}
