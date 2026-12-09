import { DOUBLE_CLICK_DEBOUNCE_MS } from '@/shared/constants';
import { createStateIcon, type TriggerVisualState } from '@/content/ui/icons';
import type { AnchorCoords } from '@/content/ui/tooltip';

export const TRIGGER_SIZE_PX = 24;
const TRIGGER_INSET_PX = 6;
const VIEWPORT_MARGIN_PX = 4;
const SINGLE_LINE_HEIGHT_THRESHOLD_PX = 48;

const STATE_ARIA_LABELS: Readonly<Record<TriggerVisualState, string>> = {
  idle: 'Plain Text: dê dois cliques para revisar ortografia e pontuação',
  loading: 'Plain Text: revisando texto...',
  success: 'Plain Text: revisão concluída',
  error: 'Plain Text: erro na revisão',
};

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

export function computeTriggerCoords(
  rect: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>,
  viewportWidth: number,
  viewportHeight: number
): AnchorCoords | null {
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const isOutOfViewport =
    rect.bottom < 0 || rect.top > viewportHeight || rect.right < 0 || rect.left > viewportWidth;
  if (isOutOfViewport) {
    return null;
  }

  const rawLeft = rect.right - TRIGGER_SIZE_PX - TRIGGER_INSET_PX;
  const left = clamp(
    rawLeft,
    VIEWPORT_MARGIN_PX,
    viewportWidth - TRIGGER_SIZE_PX - VIEWPORT_MARGIN_PX
  );

  const rawTop =
    rect.height <= SINGLE_LINE_HEIGHT_THRESHOLD_PX
      ? rect.top + (rect.height - TRIGGER_SIZE_PX) / 2
      : rect.top + TRIGGER_INSET_PX;
  const top = clamp(
    rawTop,
    VIEWPORT_MARGIN_PX,
    viewportHeight - TRIGGER_SIZE_PX - VIEWPORT_MARGIN_PX
  );

  return { left, top, size: TRIGGER_SIZE_PX };
}

export class TriggerButton {
  public readonly element: HTMLButtonElement;
  private readonly doc: Document;
  private state: TriggerVisualState = 'idle';
  private lastTriggeredAtMs = 0;

  constructor(parent: HTMLElement, onDoubleClick: () => void, doc: Document = document) {
    this.doc = doc;
    this.element = doc.createElement('button');
    this.element.type = 'button';
    this.element.className = 'pt-trigger';
    this.element.setAttribute('data-plain-text-trigger', 'true');
    this.element.hidden = true;

    this.setState('idle');

    // Mantém foco e seleção no campo de texto da página
    this.element.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });

    this.element.addEventListener('dblclick', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.handleDoubleClick(onDoubleClick);
    });

    parent.appendChild(this.element);
  }

  private handleDoubleClick(onDoubleClick: () => void): void {
    if (this.state === 'loading') {
      return;
    }
    const now = Date.now();
    if (now - this.lastTriggeredAtMs < DOUBLE_CLICK_DEBOUNCE_MS) {
      return;
    }
    this.lastTriggeredAtMs = now;
    onDoubleClick();
  }

  public resetDebounce(): void {
    this.lastTriggeredAtMs = 0;
  }

  public setState(nextState: TriggerVisualState): void {
    this.state = nextState;
    this.element.setAttribute('data-state', nextState);
    this.element.setAttribute('aria-label', STATE_ARIA_LABELS[nextState]);
    this.element.setAttribute('aria-busy', nextState === 'loading' ? 'true' : 'false');
    this.element.replaceChildren(createStateIcon(nextState, this.doc));
  }

  public getState(): TriggerVisualState {
    return this.state;
  }

  public setDescribedBy(tooltipId: string | null): void {
    if (tooltipId) {
      this.element.setAttribute('aria-describedby', tooltipId);
      return;
    }
    this.element.removeAttribute('aria-describedby');
  }

  public showAt(coords: AnchorCoords): void {
    this.element.hidden = false;
    this.element.style.left = `${String(Math.round(coords.left))}px`;
    this.element.style.top = `${String(Math.round(coords.top))}px`;
  }

  public hide(): void {
    this.element.hidden = true;
  }

  public isVisible(): boolean {
    return !this.element.hidden;
  }
}
