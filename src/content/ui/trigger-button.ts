import {
  COLOR_VISION_THEMES,
  DEFAULT_CORRECTION_SHORTCUT,
  DOUBLE_CLICK_DEBOUNCE_MS,
  SINGLE_CLICK_PREVIEW_DELAY_MS,
  type CorrectionShortcutId,
  type CustomShortcutBinding,
  type UnderlineTheme,
} from '@/shared/constants';
import { formatShortcutHint } from '@/shared/shortcut';
import {
  createCheckingIcon,
  createCleanBadgeIcon,
  createStateIcon,
  type TriggerVisualState,
} from '@/content/ui/icons';
import type { AnchorCoords } from '@/content/ui/tooltip';

export const TRIGGER_SIZE_PX = 24;
const OUTSIDE_GAP_PX = 6;
const VIEWPORT_MARGIN_PX = 4;

export type BadgeDisplayMode = 'final' | 'partial' | 'analyzing';

const STATE_ARIA_LABELS: Readonly<Record<TriggerVisualState, string>> = {
  idle: 'Plain Text: 1 clique para ver ajustes, 2 cliques para revisar',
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

/**
 * Posiciona o ícone sempre FORA da área de texto (acima da borda superior direita,
 * invertendo para abaixo da borda inferior direita apenas se o campo estiver colado
 * no topo da tela), garantindo que nunca cubra nenhuma letra mesmo em caixas que
 * expandem verticalmente (ex.: WhatsApp Web, textarea multilinha).
 */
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

  const aboveTop = rect.top - TRIGGER_SIZE_PX - OUTSIDE_GAP_PX;
  const belowTop = rect.bottom + OUTSIDE_GAP_PX;
  const fitsAbove = aboveTop >= VIEWPORT_MARGIN_PX;
  const fitsBelow = belowTop + TRIGGER_SIZE_PX <= viewportHeight - VIEWPORT_MARGIN_PX;

  let left = clamp(
    rect.right - TRIGGER_SIZE_PX,
    VIEWPORT_MARGIN_PX,
    viewportWidth - TRIGGER_SIZE_PX - VIEWPORT_MARGIN_PX
  );
  let top: number;

  if (fitsAbove) {
    top = aboveTop;
  } else if (fitsBelow) {
    top = belowTop;
  } else {
    // Campo ocupa toda a altura da tela: tenta posicionar fora da borda direita
    const rightOutside = rect.right + OUTSIDE_GAP_PX;
    if (rightOutside + TRIGGER_SIZE_PX <= viewportWidth - VIEWPORT_MARGIN_PX) {
      left = rightOutside;
    }
    top = clamp(
      rect.bottom - TRIGGER_SIZE_PX - OUTSIDE_GAP_PX,
      VIEWPORT_MARGIN_PX,
      viewportHeight - TRIGGER_SIZE_PX - VIEWPORT_MARGIN_PX
    );
  }

  return { left, top, size: TRIGGER_SIZE_PX };
}

export class TriggerButton {
  public readonly element: HTMLButtonElement;
  private readonly doc: Document;
  private readonly iconSlot: HTMLSpanElement;
  private readonly badgeEl: HTMLSpanElement;
  private readonly cleanBadgeEl: HTMLSpanElement;
  private state: TriggerVisualState = 'idle';
  private issueCount = 0;
  private badgeMode: BadgeDisplayMode = 'final';
  private aiDegraded = false;
  private verifiedClean = false;
  private analyzing = false;
  private correctionShortcut: CorrectionShortcutId = DEFAULT_CORRECTION_SHORTCUT;
  private customCorrectionShortcut: CustomShortcutBinding | null = null;
  private theme: UnderlineTheme = COLOR_VISION_THEMES.default;
  private lastTriggeredAtMs = 0;
  private singleClickTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    parent: HTMLElement,
    onDoubleClick: () => void,
    doc: Document = document,
    onWarmup?: () => void,
    onSingleClick?: () => void
  ) {
    this.doc = doc;
    this.element = doc.createElement('button');
    this.element.type = 'button';
    this.element.className = 'pt-trigger';
    this.element.setAttribute('data-plain-text-trigger', 'true');
    this.element.setAttribute('aria-expanded', 'false');
    this.element.hidden = true;

    this.iconSlot = doc.createElement('span');
    this.iconSlot.className = 'pt-trigger-icon';

    this.badgeEl = doc.createElement('span');
    this.badgeEl.className = 'pt-trigger-badge';
    this.badgeEl.setAttribute('data-plain-text-badge', 'true');
    this.badgeEl.hidden = true;

    this.cleanBadgeEl = doc.createElement('span');
    this.cleanBadgeEl.className = 'pt-trigger-clean-badge';
    this.cleanBadgeEl.setAttribute('data-plain-text-clean-badge', 'true');
    this.cleanBadgeEl.setAttribute('aria-hidden', 'true');
    this.cleanBadgeEl.appendChild(createCleanBadgeIcon(doc));
    this.cleanBadgeEl.hidden = true;

    this.element.appendChild(this.iconSlot);
    this.element.appendChild(this.badgeEl);
    this.element.appendChild(this.cleanBadgeEl);

    this.setTheme(this.theme);
    this.setState('idle');
    this.bindInteractionListeners(onDoubleClick, onWarmup, onSingleClick);
    parent.appendChild(this.element);
  }

  private bindInteractionListeners(
    onDoubleClick: () => void,
    onWarmup?: () => void,
    onSingleClick?: () => void
  ): void {
    // Mantém foco e seleção no campo de texto da página
    this.element.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });

    if (onWarmup) {
      this.element.addEventListener(
        'pointerenter',
        () => {
          if (this.state !== 'loading') {
            onWarmup();
          }
        },
        { passive: true }
      );
    }

    if (onSingleClick) {
      this.element.addEventListener('click', (event) => {
        this.handleSingleClickEvent(event, onSingleClick);
      });
    }

    this.element.addEventListener('dblclick', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.clearSingleClickTimer();
      this.handleDoubleClick(onDoubleClick);
    });
  }

  private handleSingleClickEvent(event: MouseEvent, onSingleClick: () => void): void {
    if (this.state === 'loading') {
      return;
    }
    if (event.detail >= 2) {
      this.clearSingleClickTimer();
      return;
    }
    this.clearSingleClickTimer();
    if (event.detail === 0) {
      onSingleClick();
      return;
    }
    this.singleClickTimer = setTimeout(() => {
      this.singleClickTimer = null;
      if (this.state !== 'loading') {
        onSingleClick();
      }
    }, SINGLE_CLICK_PREVIEW_DELAY_MS);
  }

  private clearSingleClickTimer(): void {
    if (this.singleClickTimer !== null) {
      clearTimeout(this.singleClickTimer);
      this.singleClickTimer = null;
    }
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
    this.clearSingleClickTimer();
    this.lastTriggeredAtMs = 0;
  }

  public setExpanded(expanded: boolean): void {
    this.element.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  private renderTriggerIcon(): void {
    const icon =
      this.state === 'idle' && this.analyzing
        ? createCheckingIcon(this.doc)
        : createStateIcon(this.state, this.doc);
    this.iconSlot.replaceChildren(icon);
  }

  public setState(nextState: TriggerVisualState): void {
    this.state = nextState;
    this.element.setAttribute('data-state', nextState);
    this.element.setAttribute('aria-busy', nextState === 'loading' ? 'true' : 'false');
    if (nextState !== 'idle' && this.analyzing) {
      this.analyzing = false;
      this.element.removeAttribute('data-analyzing');
    }
    if (nextState === 'loading') {
      this.clearSingleClickTimer();
    }
    this.renderTriggerIcon();
    this.syncBadgeVisibility();
    this.syncAriaLabel();
  }

  public setAnalyzing(analyzing: boolean): void {
    const next = analyzing && this.state === 'idle';
    if (this.analyzing === next) {
      return;
    }
    this.analyzing = next;
    if (next) {
      this.element.setAttribute('data-analyzing', 'true');
    } else {
      this.element.removeAttribute('data-analyzing');
    }
    this.renderTriggerIcon();
    this.syncBadgeContentAndVisibility();
    this.syncAriaLabel();
  }

  public isAnalyzing(): boolean {
    return this.analyzing;
  }

  public setTheme(theme: UnderlineTheme): void {
    this.theme = theme;
    this.badgeEl.style.setProperty('--pt-badge-bg', theme.badgeBg);
    this.badgeEl.style.setProperty('--pt-badge-text', theme.badgeText);
    this.badgeEl.style.setProperty('--pt-checking-badge-bg', theme.checkingBadgeBg);
    this.badgeEl.style.setProperty('--pt-checking-badge-text', theme.checkingBadgeText);
    this.element.style.setProperty('--pt-clean-badge-bg', theme.cleanBadgeBg);
    this.element.style.setProperty('--pt-clean-badge-text', theme.cleanBadgeText);
    this.element.style.setProperty('--pt-clean-surface-bg', theme.cleanSurfaceBg);
    this.element.style.setProperty('--pt-clean-border', theme.cleanBorder);
    this.element.style.setProperty('--pt-clean-icon-color', theme.cleanIconColor);
    this.element.style.setProperty('--pt-clean-ring', theme.cleanRing);
    this.element.style.setProperty('--pt-checking-color', theme.checkingColor);
    this.element.style.setProperty('--pt-checking-surface-bg', theme.checkingSurfaceBg);
    this.element.style.setProperty('--pt-checking-border', theme.checkingBorder);
    this.element.style.setProperty('--pt-checking-ring', theme.checkingRing);
    this.element.setAttribute('data-color-profile', theme.profile);
    this.element.setAttribute('data-checking-color', theme.checkingColor);
    this.cleanBadgeEl.setAttribute('data-color-profile', theme.profile);
    this.cleanBadgeEl.setAttribute('data-clean-color', theme.cleanBadgeBg);
  }

  public setIssueCount(count: number, theme: UnderlineTheme): void {
    this.issueCount = Math.max(0, count);
    if (this.issueCount > 0) {
      this.verifiedClean = false;
    }
    this.setTheme(theme);
    this.element.setAttribute('data-issue-count', String(this.issueCount));
    this.syncBadgeContentAndVisibility();
    this.syncAriaLabel();
  }

  public setBadgeMode(mode: BadgeDisplayMode, aiDegraded = false): void {
    if (this.badgeMode === mode && this.aiDegraded === aiDegraded) {
      return;
    }
    this.badgeMode = mode;
    this.aiDegraded = aiDegraded;
    this.syncBadgeContentAndVisibility();
    this.syncAriaLabel();
  }

  public setVerifiedClean(clean: boolean): void {
    const next = clean && this.issueCount === 0;
    if (this.verifiedClean === next) {
      this.syncBadgeContentAndVisibility();
      return;
    }
    this.verifiedClean = next;
    this.syncBadgeContentAndVisibility();
    this.syncAriaLabel();
  }

  public setCorrectionShortcut(
    shortcut: CorrectionShortcutId,
    customBinding: CustomShortcutBinding | null = null
  ): void {
    this.correctionShortcut = shortcut;
    this.customCorrectionShortcut = customBinding;
    this.syncAriaLabel();
  }

  public isVerifiedClean(): boolean {
    return this.verifiedClean;
  }

  private isCleanIndicatorActive(): boolean {
    return (
      this.verifiedClean &&
      this.issueCount === 0 &&
      this.badgeMode === 'final' &&
      !this.analyzing &&
      (this.state === 'success' || this.state === 'idle')
    );
  }

  private resolveEffectiveBadgeMode(): BadgeDisplayMode {
    if (this.badgeMode === 'analyzing' && this.issueCount === 0) {
      return 'analyzing';
    }
    if (this.badgeMode === 'partial' && this.issueCount > 0) {
      return 'partial';
    }
    return 'final';
  }

  private formatBadgeText(mode: BadgeDisplayMode): string {
    if (mode === 'analyzing') {
      return '…';
    }
    if (this.issueCount > 9) {
      return '9+';
    }
    return mode === 'partial' ? `${String(this.issueCount)}+` : String(this.issueCount);
  }

  private syncBadgeContentAndVisibility(): void {
    const effectiveMode = this.resolveEffectiveBadgeMode();
    const showClean = this.isCleanIndicatorActive();
    const showBadge =
      this.state === 'idle' && (effectiveMode === 'analyzing' || this.issueCount > 0);
    this.badgeEl.textContent = showBadge ? this.formatBadgeText(effectiveMode) : '';
    this.badgeEl.setAttribute('data-badge-mode', effectiveMode);
    if (this.aiDegraded && effectiveMode === 'partial') {
      this.badgeEl.setAttribute('data-ai-degraded', 'true');
    } else {
      this.badgeEl.removeAttribute('data-ai-degraded');
    }
    this.badgeEl.hidden = !showBadge;
    this.cleanBadgeEl.hidden = !showClean;
    if (showClean) {
      this.element.setAttribute('data-clean', 'true');
      return;
    }
    this.element.removeAttribute('data-clean');
  }

  private syncBadgeVisibility(): void {
    this.syncBadgeContentAndVisibility();
  }

  private formatActionHint(verb: 'corrigir' | 'revisar'): string {
    const shortcutLabel = formatShortcutHint(
      this.correctionShortcut,
      this.customCorrectionShortcut
    );
    if (!shortcutLabel) {
      return `2 cliques para ${verb}`;
    }
    return `2 cliques ou ${shortcutLabel} para ${verb}`;
  }

  private formatIssueCountIdleLabel(effectiveMode: BadgeDisplayMode): string {
    const plural = this.issueCount === 1 ? 'possível ajuste' : 'possíveis ajustes';
    const actionHint = this.formatActionHint('corrigir');
    if (this.analyzing) {
      return `Plain Text: verificando erros (pelo menos ${String(this.issueCount)} ${plural}) — 1 clique para ver detalhes, ${actionHint}`;
    }
    if (effectiveMode === 'partial') {
      const suffix = this.aiDegraded
        ? 'pré-análise por IA indisponível'
        : 'verificação completa pendente';
      return `Plain Text: pelo menos ${String(this.issueCount)} ${plural} (${suffix}) — 1 clique para ver detalhes, ${actionHint}`;
    }
    return `Plain Text: ${String(this.issueCount)} ${plural} — 1 clique para ver detalhes, ${actionHint}`;
  }

  private buildIdleAriaLabel(): string {
    const effectiveMode = this.resolveEffectiveBadgeMode();
    if (this.issueCount > 0) {
      return this.formatIssueCountIdleLabel(effectiveMode);
    }
    if (this.analyzing || effectiveMode === 'analyzing') {
      return `Plain Text: verificando erros no texto — 1 clique para ver detalhes, ${this.formatActionHint('corrigir')}`;
    }
    return `Plain Text: 1 clique para ver ajustes, ${this.formatActionHint('revisar')}`;
  }

  private syncAriaLabel(): void {
    let label = STATE_ARIA_LABELS[this.state];
    if (this.isCleanIndicatorActive()) {
      label =
        this.state === 'success'
          ? 'Plain Text: texto sem erros após a correção'
          : 'Plain Text: texto revisado sem erros';
    } else if (this.state === 'idle') {
      label = this.buildIdleAriaLabel();
    }
    this.element.setAttribute('aria-label', label);
    this.element.title = label;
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
    this.clearSingleClickTimer();
    this.element.hidden = true;
  }

  public isVisible(): boolean {
    return !this.element.hidden;
  }
}
