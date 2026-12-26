import { SHORTCUT_HINT_DURATION_MS, SHORTCUT_HINT_FADE_MS } from '@/shared/constants';
import type { AnchorCoords } from '@/content/ui/tooltip';

const HINT_HEIGHT_ESTIMATE_PX = 24;
const HINT_GAP_PX = 8;
const VIEWPORT_MARGIN_PX = 6;

export interface ShortcutHintPayload {
  readonly label: string;
  readonly isMouse: boolean;
}

export class ShortcutHintBubble {
  public readonly element: HTMLDivElement;
  private readonly doc: Document;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(parent: HTMLElement, doc: Document = document) {
    this.doc = doc;
    this.element = doc.createElement('div');
    this.element.className = 'pt-shortcut-hint';
    this.element.setAttribute('data-plain-text-shortcut-hint', 'true');
    this.element.setAttribute('aria-hidden', 'true');
    this.element.hidden = true;
    parent.appendChild(this.element);
  }

  public show(
    payload: ShortcutHintPayload,
    anchor: AnchorCoords,
    viewportWidth: number,
    durationMs: number = SHORTCUT_HINT_DURATION_MS
  ): void {
    this.clearTimers();
    this.element.removeAttribute('data-fading');
    this.element.setAttribute('data-shortcut-label', payload.label);

    const prefix = this.doc.createTextNode(payload.isMouse ? 'Ou use ' : 'Ou aperte ');
    const keyChip = this.doc.createElement('kbd');
    keyChip.className = 'pt-shortcut-kbd';
    keyChip.textContent = payload.label;
    const suffix = this.doc.createTextNode(' para corrigir');
    this.element.replaceChildren(prefix, keyChip, suffix);

    this.element.hidden = false;
    this.updatePosition(anchor, viewportWidth);

    const safeDurationMs = Math.max(SHORTCUT_HINT_FADE_MS, durationMs);
    const fadeDelayMs = Math.max(0, safeDurationMs - SHORTCUT_HINT_FADE_MS);
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null;
      this.element.setAttribute('data-fading', 'true');
    }, fadeDelayMs);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      this.hide();
    }, safeDurationMs);
  }

  public updatePosition(anchor: AnchorCoords, viewportWidth: number): void {
    if (this.element.hidden) {
      return;
    }
    const rightOffset = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - (anchor.left + anchor.size));
    const measuredHeight = this.element.getBoundingClientRect().height || HINT_HEIGHT_ESTIMATE_PX;
    const placeAbove = anchor.top >= measuredHeight + HINT_GAP_PX + VIEWPORT_MARGIN_PX;
    const topPos = placeAbove
      ? anchor.top - measuredHeight - HINT_GAP_PX
      : anchor.top + anchor.size + HINT_GAP_PX;

    this.element.style.right = `${String(Math.round(rightOffset))}px`;
    this.element.style.top = `${String(Math.round(topPos))}px`;
    this.element.setAttribute('data-placement', placeAbove ? 'above' : 'below');
  }

  public hide(): void {
    this.clearTimers();
    this.element.hidden = true;
    this.element.removeAttribute('data-fading');
  }

  public isVisible(): boolean {
    return !this.element.hidden;
  }

  private clearTimers(): void {
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }
}
