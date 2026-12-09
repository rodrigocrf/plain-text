const TOOLTIP_TEXT = 'Dê dois cliques para corrigir';
const TOOLTIP_HEIGHT_ESTIMATE_PX = 32;
const VIEWPORT_MARGIN_PX = 6;
const TRIGGER_GAP_PX = 6;

export interface AnchorCoords {
  readonly left: number;
  readonly top: number;
  readonly size: number;
}

export class OnboardingTooltip {
  public readonly element: HTMLDivElement;

  constructor(parent: HTMLElement, doc: Document = document) {
    this.element = doc.createElement('div');
    this.element.className = 'pt-tooltip';
    this.element.setAttribute('role', 'tooltip');
    this.element.setAttribute('id', 'pt-onboarding-tooltip');
    this.element.textContent = TOOLTIP_TEXT;
    this.element.hidden = true;

    this.element.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });

    parent.appendChild(this.element);
  }

  public show(anchor: AnchorCoords, viewportWidth: number): void {
    this.element.hidden = false;
    this.updatePosition(anchor, viewportWidth);
  }

  public updatePosition(anchor: AnchorCoords, viewportWidth: number): void {
    if (this.element.hidden) {
      return;
    }
    const rightOffset = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - (anchor.left + anchor.size));
    const placeAbove =
      anchor.top > TOOLTIP_HEIGHT_ESTIMATE_PX + TRIGGER_GAP_PX + VIEWPORT_MARGIN_PX;
    const topPos = placeAbove
      ? anchor.top - TOOLTIP_HEIGHT_ESTIMATE_PX - TRIGGER_GAP_PX
      : anchor.top + anchor.size + TRIGGER_GAP_PX;

    this.element.style.right = `${String(Math.round(rightOffset))}px`;
    this.element.style.top = `${String(Math.round(topPos))}px`;
  }

  public hide(): void {
    this.element.hidden = true;
  }

  public isVisible(): boolean {
    return !this.element.hidden;
  }
}
