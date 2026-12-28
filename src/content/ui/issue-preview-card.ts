import { truncateExcerpt } from '@/core/text/correction-describer';
import type { UnderlineTheme } from '@/shared/constants';
import type { AnchorCoords } from '@/content/ui/tooltip';
import type { ViewportTextBox } from '@/content/ui/underline-overlay';

const VIEWPORT_MARGIN_PX = 8;
const HOVER_GAP_ABOVE_PX = 8;
const HOVER_GAP_BELOW_PX = 8;
const SUMMARY_GAP_PX = 8;
const FALLBACK_HOVER_WIDTH_PX = 260;
const FALLBACK_HOVER_HEIGHT_PX = 76;
const FALLBACK_SUMMARY_WIDTH_PX = 320;
const FALLBACK_SUMMARY_HEIGHT_PX = 160;
const MAX_DISPLAY_EXCERPT_CHARS = 48;
const MAX_VISIBLE_SUMMARY_ITEMS = 50;
const HOVER_FOOTER_HINT = 'Dê dois cliques no ícone para corrigir';

export type IssueCardMode = 'hover' | 'summary';

export interface IssuePreviewItem {
  readonly originalText: string;
  readonly description: string;
  readonly suggestion?: string;
}

export interface IssueHoverPayload {
  readonly issueIndex: number;
  readonly item: IssuePreviewItem;
  readonly theme: UnderlineTheme;
  readonly footerHint?: string;
}

export type IssueNoticeVariant = 'info' | 'warning';

export interface IssueSummaryPayload {
  readonly items: readonly IssuePreviewItem[];
  readonly isAnalyzing: boolean;
  readonly isClean?: boolean;
  readonly emptyMessage: string;
  readonly notice?: string;
  readonly noticeVariant?: IssueNoticeVariant;
  readonly footerHint?: string;
  readonly openEditorLabel?: string;
  readonly theme: UnderlineTheme;
}

export interface IssuePreviewCardCallbacks {
  readonly onClose?: () => void;
  readonly onOpenEditor?: () => void;
  readonly onPointerEnter?: () => void;
  readonly onPointerLeave?: () => void;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function createDiffRow(
  item: IssuePreviewItem,
  theme: UnderlineTheme,
  doc: Document
): HTMLDivElement | null {
  if (item.originalText.trim().length === 0) {
    return null;
  }
  const row = doc.createElement('div');
  row.className = 'pt-issue-diff';

  const origChip = doc.createElement('span');
  origChip.className = 'pt-issue-original';
  origChip.style.borderColor = theme.underlineColor;
  origChip.textContent = truncateExcerpt(item.originalText, MAX_DISPLAY_EXCERPT_CHARS);
  row.appendChild(origChip);

  if (item.suggestion !== undefined && item.suggestion !== item.originalText) {
    const arrow = doc.createElement('span');
    arrow.className = 'pt-issue-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    row.appendChild(arrow);

    const suggChip = doc.createElement('span');
    suggChip.className = 'pt-issue-suggestion';
    suggChip.style.backgroundColor = theme.highlightBg;
    suggChip.style.borderColor = theme.highlightBorder;
    suggChip.textContent =
      item.suggestion.trim().length === 0
        ? '(remover)'
        : truncateExcerpt(item.suggestion, MAX_DISPLAY_EXCERPT_CHARS);
    row.appendChild(suggChip);
  }

  return row;
}

function createIssueEntryNode(
  item: IssuePreviewItem,
  theme: UnderlineTheme,
  doc: Document,
  tagName: 'div' | 'li'
): HTMLElement {
  const entry = doc.createElement(tagName);
  entry.className = 'pt-issue-item';

  const diffRow = createDiffRow(item, theme, doc);
  if (diffRow) {
    entry.appendChild(diffRow);
  }

  const desc = doc.createElement('p');
  desc.className = 'pt-issue-desc';
  desc.textContent = item.description;
  entry.appendChild(desc);
  return entry;
}

function resolveSummaryTitle(itemCount: number, isAnalyzing: boolean, isClean = false): string {
  if (itemCount === 0) {
    if (isAnalyzing) {
      return 'Analisando texto...';
    }
    return isClean ? 'Texto sem erros' : 'Revisão de texto';
  }
  if (itemCount === 1) {
    return '1 ajuste sugerido';
  }
  return `${String(itemCount)} ajustes sugeridos`;
}

function createSummaryHeader(
  titleText: string,
  onClose: (() => void) | undefined,
  doc: Document
): HTMLDivElement {
  const header = doc.createElement('div');
  header.className = 'pt-issue-header';

  const title = doc.createElement('span');
  title.className = 'pt-issue-title';
  title.textContent = titleText;
  header.appendChild(title);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pt-issue-close';
  closeBtn.setAttribute('aria-label', 'Fechar detalhes das correções');
  closeBtn.setAttribute('data-action', 'close-issue-card');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  closeBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClose?.();
  });
  header.appendChild(closeBtn);
  return header;
}

function createSummaryList(
  items: readonly IssuePreviewItem[],
  theme: UnderlineTheme,
  doc: Document
): HTMLUListElement {
  const list = doc.createElement('ul');
  list.className = 'pt-issue-list';
  const visibleItems = items.slice(0, MAX_VISIBLE_SUMMARY_ITEMS);
  for (const item of visibleItems) {
    list.appendChild(createIssueEntryNode(item, theme, doc, 'li'));
  }
  const hiddenCount = items.length - visibleItems.length;
  if (hiddenCount > 0) {
    const more = doc.createElement('li');
    more.className = 'pt-issue-more';
    more.textContent =
      hiddenCount === 1 ? '+ 1 outro ajuste' : `+ ${String(hiddenCount)} outros ajustes`;
    list.appendChild(more);
  }
  return list;
}

function createNoticeNode(
  text: string,
  variant: IssueNoticeVariant,
  doc: Document
): HTMLParagraphElement {
  const notice = doc.createElement('p');
  notice.className = 'pt-issue-notice';
  notice.setAttribute('data-plain-text-issue-notice', 'true');
  notice.setAttribute('data-variant', variant);
  notice.textContent = text;
  return notice;
}

function createFooterNode(text: string, doc: Document): HTMLParagraphElement {
  const footer = doc.createElement('p');
  footer.className = 'pt-issue-footer';
  footer.textContent = text;
  return footer;
}

function createEditorActionRow(
  label: string,
  onOpenEditor: () => void,
  doc: Document
): HTMLDivElement {
  const row = doc.createElement('div');
  row.className = 'pt-issue-actions';

  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'pt-issue-editor-btn';
  btn.setAttribute('data-action', 'open-editor');
  btn.textContent = label;
  btn.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onOpenEditor();
  });

  row.appendChild(btn);
  return row;
}

export class IssuePreviewCard {
  public readonly element: HTMLDivElement;
  private readonly doc: Document;
  private readonly callbacks: IssuePreviewCardCallbacks;
  private mode: IssueCardMode | null = null;
  private hoveredIssueIndex: number | null = null;

  constructor(
    parent: HTMLElement,
    callbacks: IssuePreviewCardCallbacks = {},
    doc: Document = document
  ) {
    this.doc = doc;
    this.callbacks = callbacks;
    this.element = doc.createElement('div');
    this.element.className = 'pt-issue-card';
    this.element.setAttribute('role', 'region');
    this.element.setAttribute('aria-label', 'Descrição das correções sugeridas');
    this.element.setAttribute('data-plain-text-issue-card', 'true');
    this.element.hidden = true;

    this.element.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.element.addEventListener('mouseenter', () => {
      this.callbacks.onPointerEnter?.();
    });
    this.element.addEventListener('mouseleave', () => {
      this.callbacks.onPointerLeave?.();
    });

    parent.appendChild(this.element);
  }

  public showHover(
    payload: IssueHoverPayload,
    anchor: ViewportTextBox,
    viewportWidth: number,
    viewportHeight: number
  ): void {
    this.mode = 'hover';
    this.hoveredIssueIndex = payload.issueIndex;
    this.element.setAttribute('data-mode', 'hover');
    this.element.setAttribute('data-issue-index', String(payload.issueIndex));
    this.element.style.borderLeftColor = payload.theme.underlineColor;

    const entry = createIssueEntryNode(payload.item, payload.theme, this.doc, 'div');
    const footer = createFooterNode(payload.footerHint ?? HOVER_FOOTER_HINT, this.doc);
    this.element.replaceChildren(entry, footer);
    this.element.hidden = false;
    this.updateHoverPosition(anchor, viewportWidth, viewportHeight);
  }

  private buildSummaryChildren(payload: IssueSummaryPayload): HTMLElement[] {
    const children: HTMLElement[] = [
      createSummaryHeader(
        resolveSummaryTitle(payload.items.length, payload.isAnalyzing, payload.isClean),
        this.callbacks.onClose,
        this.doc
      ),
    ];
    if (payload.notice) {
      children.push(createNoticeNode(payload.notice, payload.noticeVariant ?? 'info', this.doc));
    }
    if (payload.items.length > 0) {
      children.push(createSummaryList(payload.items, payload.theme, this.doc));
    } else {
      const empty = this.doc.createElement('p');
      empty.className = 'pt-issue-empty';
      empty.textContent = payload.emptyMessage;
      children.push(empty);
    }
    if (payload.footerHint) {
      children.push(createFooterNode(payload.footerHint, this.doc));
    }
    if (this.callbacks.onOpenEditor) {
      children.push(
        createEditorActionRow(
          payload.openEditorLabel ?? 'Abrir no Editor',
          this.callbacks.onOpenEditor,
          this.doc
        )
      );
    }
    return children;
  }

  public showSummary(
    payload: IssueSummaryPayload,
    anchor: AnchorCoords,
    viewportWidth: number,
    viewportHeight: number
  ): void {
    this.mode = 'summary';
    this.hoveredIssueIndex = null;
    this.element.setAttribute('data-mode', 'summary');
    this.element.removeAttribute('data-issue-index');
    this.element.style.borderLeftColor =
      payload.items.length === 0 && payload.isClean
        ? payload.theme.cleanBorder
        : payload.theme.underlineColor;

    this.element.replaceChildren(...this.buildSummaryChildren(payload));
    this.element.hidden = false;
    this.updateSummaryPosition(anchor, viewportWidth, viewportHeight);
  }

  public updateHoverPosition(
    anchor: ViewportTextBox,
    viewportWidth: number,
    viewportHeight: number
  ): void {
    if (this.element.hidden || this.mode !== 'hover') {
      return;
    }
    const { width, height } = this.measureCardSize(
      FALLBACK_HOVER_WIDTH_PX,
      FALLBACK_HOVER_HEIGHT_PX
    );
    const preferredLeft = anchor.left + anchor.width / 2 - width / 2;
    const left = clamp(
      preferredLeft,
      VIEWPORT_MARGIN_PX,
      viewportWidth - width - VIEWPORT_MARGIN_PX
    );
    const aboveTop = anchor.top - height - HOVER_GAP_ABOVE_PX;
    const belowTop = anchor.bottom + HOVER_GAP_BELOW_PX;
    const top =
      aboveTop >= VIEWPORT_MARGIN_PX
        ? aboveTop
        : clamp(belowTop, VIEWPORT_MARGIN_PX, viewportHeight - height - VIEWPORT_MARGIN_PX);

    this.applyPosition(left, top);
  }

  public updateSummaryPosition(
    anchor: AnchorCoords,
    viewportWidth: number,
    viewportHeight: number
  ): void {
    if (this.element.hidden || this.mode !== 'summary') {
      return;
    }
    const { width, height } = this.measureCardSize(
      FALLBACK_SUMMARY_WIDTH_PX,
      FALLBACK_SUMMARY_HEIGHT_PX
    );
    const preferredLeft = anchor.left + anchor.size - width;
    const left = clamp(
      preferredLeft,
      VIEWPORT_MARGIN_PX,
      viewportWidth - width - VIEWPORT_MARGIN_PX
    );
    const aboveTop = anchor.top - height - SUMMARY_GAP_PX;
    const belowTop = anchor.top + anchor.size + SUMMARY_GAP_PX;
    const top =
      aboveTop >= VIEWPORT_MARGIN_PX
        ? aboveTop
        : clamp(belowTop, VIEWPORT_MARGIN_PX, viewportHeight - height - VIEWPORT_MARGIN_PX);

    this.applyPosition(left, top);
  }

  public hide(): void {
    this.mode = null;
    this.hoveredIssueIndex = null;
    this.element.hidden = true;
    this.element.removeAttribute('data-mode');
    this.element.removeAttribute('data-issue-index');
  }

  public isVisible(): boolean {
    return !this.element.hidden;
  }

  public getMode(): IssueCardMode | null {
    return this.mode;
  }

  public getHoveredIssueIndex(): number | null {
    return this.hoveredIssueIndex;
  }

  private measureCardSize(
    fallbackWidth: number,
    fallbackHeight: number
  ): { readonly width: number; readonly height: number } {
    const rect = this.element.getBoundingClientRect();
    return {
      width: rect.width > 0 ? rect.width : fallbackWidth,
      height: rect.height > 0 ? rect.height : fallbackHeight,
    };
  }

  private applyPosition(left: number, top: number): void {
    this.element.style.right = '';
    this.element.style.left = `${String(Math.round(left))}px`;
    this.element.style.top = `${String(Math.round(top))}px`;
  }
}
