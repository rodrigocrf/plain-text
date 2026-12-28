import { truncateExcerpt } from '@/core/text/correction-describer';
import { resolveIssueDisplayDiff, type IssueDisplayDiff } from '@/core/text/issue-display';
import {
  COLOR_VISION_THEMES,
  HOVER_CARD_HIDE_DELAY_MS,
  type ColorVisionProfile,
  type UnderlineTheme,
} from '@/shared/constants';
import type { SpellcheckWordSpan } from '@/shared/messages';
import { collectEditorTextSegments, createEditorRangeForSpan } from '@/editor/rich-text-applier';
import { appendVisualizedDiffText } from '@/editor/ui-helpers';

const SVG_NS = 'http://www.w3.org/2000/svg';
const UNDERLINE_SVG_HEIGHT_PX = 4;
const UNDERLINE_VERTICAL_OFFSET_PX = 1;
const MAX_VISIBLE_RECTS = 200;
const HIT_HORIZONTAL_PADDING_PX = 2;
const HIT_TOP_PADDING_PX = 2;
const HIT_BOTTOM_PADDING_PX = 6;
const VIEWPORT_MARGIN_PX = 8;
const HOVER_GAP_PX = 8;
const FALLBACK_HOVER_WIDTH_PX = 280;
const FALLBACK_HOVER_HEIGHT_PX = 96;
const MAX_HOVER_EXCERPT_CHARS = 48;
const DEFAULT_HOVER_DESC =
  'Este trecho pode divergir das regras de ortografia, pontuação ou concordância do português.';

interface MeasuredOverlayBox {
  readonly spanIndex: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly bottom: number;
}

export interface EditorOverlayCallbacks {
  readonly onApplyIssue: (span: SpellcheckWordSpan) => void;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function clipRectToViewport(
  rect: DOMRectReadOnly,
  bounds: DOMRectReadOnly,
  spanIndex: number
): MeasuredOverlayBox | null {
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const left = Math.max(rect.left, bounds.left);
  const right = Math.min(rect.right, bounds.right);
  const top = Math.max(rect.top, bounds.top);
  const bottom = Math.min(rect.bottom, bounds.bottom);
  if (right - left < 2 || bottom - top < 2) {
    return null;
  }
  return { spanIndex, left, top, width: right - left, height: bottom - top, bottom };
}

function createDashedLine(
  doc: Document,
  width: number,
  stroke: string,
  strokeWidth: string
): SVGLineElement {
  const line = doc.createElementNS(SVG_NS, 'line');
  line.setAttribute('x1', '0');
  line.setAttribute('y1', '2');
  line.setAttribute('x2', String(width));
  line.setAttribute('y2', '2');
  line.setAttribute('stroke', stroke);
  line.setAttribute('stroke-width', strokeWidth);
  line.setAttribute('stroke-dasharray', '6 3');
  return line;
}

function createUnderlineSvg(
  box: MeasuredOverlayBox,
  theme: UnderlineTheme,
  doc: Document
): SVGSVGElement {
  const width = Math.max(4, Math.round(box.width));
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ed-underline-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(UNDERLINE_SVG_HEIGHT_PX));
  svg.setAttribute('viewBox', `0 0 ${String(width)} ${String(UNDERLINE_SVG_HEIGHT_PX)}`);
  svg.setAttribute('data-issue-index', String(box.spanIndex));
  svg.setAttribute('data-underline-color', theme.underlineColor);
  svg.setAttribute('data-underline-pattern', theme.pattern);
  svg.style.left = `${String(Math.round(box.left))}px`;
  svg.style.top = `${String(Math.round(box.bottom - UNDERLINE_VERTICAL_OFFSET_PX))}px`;

  if (theme.pattern === 'dashed') {
    if (theme.underlineHaloColor) {
      svg.appendChild(createDashedLine(doc, width, theme.underlineHaloColor, '3.6'));
    }
    svg.appendChild(createDashedLine(doc, width, theme.underlineColor, '2'));
    return svg;
  }

  const bar = doc.createElementNS(SVG_NS, 'rect');
  bar.setAttribute('x', '0');
  bar.setAttribute('y', '1');
  bar.setAttribute('width', String(width));
  bar.setAttribute('height', '2');
  bar.setAttribute('rx', '1');
  bar.setAttribute('fill', theme.underlineColor);
  svg.appendChild(bar);
  return svg;
}

function createCorrectionMark(
  box: MeasuredOverlayBox,
  theme: UnderlineTheme,
  doc: Document
): HTMLDivElement {
  const mark = doc.createElement('div');
  mark.className = 'ed-correction-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.setAttribute('data-highlight-border', theme.highlightBorder);
  mark.style.left = `${String(Math.round(box.left - 1))}px`;
  mark.style.top = `${String(Math.round(box.top - 1))}px`;
  mark.style.width = `${String(Math.max(4, Math.round(box.width + 2)))}px`;
  mark.style.height = `${String(Math.max(6, Math.round(box.height + 2)))}px`;
  mark.style.backgroundColor = theme.highlightBg;
  if (theme.pattern === 'dashed') {
    mark.style.border = `1.5px solid ${theme.highlightBorder}`;
  } else {
    mark.style.borderBottom = `1.5px solid ${theme.highlightBorder}`;
  }
  return mark;
}

function isPointInsideBox(x: number, y: number, box: MeasuredOverlayBox): boolean {
  return (
    x >= box.left - HIT_HORIZONTAL_PADDING_PX &&
    x <= box.left + box.width + HIT_HORIZONTAL_PADDING_PX &&
    y >= box.top - HIT_TOP_PADDING_PX &&
    y <= box.bottom + HIT_BOTTOM_PADDING_PX
  );
}

function measureVisibleSpans(
  canvas: HTMLElement,
  viewportBounds: DOMRectReadOnly,
  spans: readonly SpellcheckWordSpan[]
): MeasuredOverlayBox[] {
  if (spans.length === 0 || viewportBounds.width <= 0 || viewportBounds.height <= 0) {
    return [];
  }
  const segments = collectEditorTextSegments(canvas);
  const boxes: MeasuredOverlayBox[] = [];

  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    if (!span) {
      continue;
    }
    const range = createEditorRangeForSpan(canvas, segments, span.start, span.end);
    if (!range) {
      continue;
    }
    for (const rect of Array.from(range.getClientRects())) {
      const clipped = clipRectToViewport(rect, viewportBounds, i);
      if (clipped) {
        boxes.push(clipped);
        if (boxes.length >= MAX_VISIBLE_RECTS) {
          return boxes;
        }
      }
    }
  }
  return boxes;
}

function buildHoverDiffRow(
  display: IssueDisplayDiff,
  theme: UnderlineTheme,
  doc: Document
): HTMLDivElement {
  const row = doc.createElement('div');
  row.className = 'ed-hover-diff';

  const orig = doc.createElement('span');
  orig.className = 'ed-hover-original';
  orig.style.borderColor = theme.underlineColor;
  appendVisualizedDiffText(
    orig,
    truncateExcerpt(display.original, MAX_HOVER_EXCERPT_CHARS),
    display.highlightSpaces,
    'ed-hover-ws',
    doc
  );
  row.appendChild(orig);

  if (display.suggestion !== undefined && display.suggestion !== display.original) {
    const arrow = doc.createElement('span');
    arrow.className = 'ed-hover-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    row.appendChild(arrow);

    const sugg = doc.createElement('span');
    sugg.className = 'ed-hover-suggestion';
    sugg.style.backgroundColor = theme.highlightBg;
    sugg.style.borderColor = theme.highlightBorder;
    const suggText =
      display.suggestion.trim().length === 0
        ? '(remover)'
        : truncateExcerpt(display.suggestion, MAX_HOVER_EXCERPT_CHARS);
    appendVisualizedDiffText(sugg, suggText, display.highlightSpaces, 'ed-hover-ws', doc);
    row.appendChild(sugg);
  }
  return row;
}

/**
 * Camada visual de sublinhados retos SVG, marca-texto temporário pós-correção e card
 * flutuante no hover — espelhando exatamente a experiência das caixas de texto dos sites,
 * com recorte de viewport para manter 60 FPS mesmo em documentos de qualquer tamanho.
 */
export class EditorVisualOverlay {
  private readonly doc: Document;
  private readonly win: Window;
  private readonly viewportEl: HTMLElement;
  private readonly canvasEl: HTMLElement;
  private readonly highlightLayer: HTMLDivElement;
  private readonly underlineLayer: HTMLDivElement;
  private readonly hoverCard: HTMLDivElement;
  private readonly callbacks: EditorOverlayCallbacks;

  private theme: UnderlineTheme = COLOR_VISION_THEMES.default;
  private sourceText = '';
  private currentIssues: readonly SpellcheckWordSpan[] = [];
  private currentHighlights: readonly SpellcheckWordSpan[] = [];
  private renderedBoxes: readonly MeasuredOverlayBox[] = [];
  private hoveredIssueIndex: number | null = null;
  private isPointerOverCard = false;
  private hoverHideTimer: ReturnType<typeof setTimeout> | null = null;
  private footerHint = 'Clique em Corrigir texto ou use o atalho para aplicar';

  constructor(
    mountRoot: HTMLElement,
    viewportEl: HTMLElement,
    canvasEl: HTMLElement,
    callbacks: EditorOverlayCallbacks,
    doc: Document = document,
    win: Window = window
  ) {
    this.doc = doc;
    this.win = win;
    this.viewportEl = viewportEl;
    this.canvasEl = canvasEl;
    this.callbacks = callbacks;

    this.highlightLayer = doc.createElement('div');
    this.highlightLayer.className = 'ed-highlight-layer';
    this.highlightLayer.setAttribute('data-editor-highlights', 'true');
    this.highlightLayer.setAttribute('data-highlight-count', '0');

    this.underlineLayer = doc.createElement('div');
    this.underlineLayer.className = 'ed-underline-layer';
    this.underlineLayer.setAttribute('data-editor-underlines', 'true');
    this.underlineLayer.setAttribute('data-issue-count', '0');

    this.hoverCard = doc.createElement('div');
    this.hoverCard.className = 'ed-hover-card';
    this.hoverCard.setAttribute('role', 'region');
    this.hoverCard.setAttribute('aria-label', 'Sugestão de correção');
    this.hoverCard.setAttribute('data-editor-hover-card', 'true');
    this.hoverCard.hidden = true;

    this.hoverCard.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.hoverCard.addEventListener('mouseenter', () => {
      this.isPointerOverCard = true;
      this.clearHoverHideTimer();
    });
    this.hoverCard.addEventListener('mouseleave', () => {
      this.isPointerOverCard = false;
      this.scheduleHoverHide();
    });

    mountRoot.appendChild(this.highlightLayer);
    mountRoot.appendChild(this.underlineLayer);
    mountRoot.appendChild(this.hoverCard);
  }

  public setColorVisionProfile(profile: ColorVisionProfile): void {
    this.theme = COLOR_VISION_THEMES[profile];
    this.underlineLayer.setAttribute('data-color-profile', profile);
    this.highlightLayer.setAttribute('data-color-profile', profile);
    this.refreshGeometry();
  }

  public setFooterHint(hint: string): void {
    this.footerHint = hint;
  }

  public renderIssues(sourceText: string, issues: readonly SpellcheckWordSpan[]): void {
    this.sourceText = sourceText;
    this.currentIssues = issues;
    this.hideHoverCard();
    this.refreshUnderlines();
  }

  public renderHighlights(spans: readonly SpellcheckWordSpan[]): void {
    this.currentHighlights = spans;
    this.highlightLayer.removeAttribute('data-fading');
    this.refreshHighlights();
  }

  public setHighlightsFading(fading: boolean): void {
    if (fading) {
      this.highlightLayer.setAttribute('data-fading', 'true');
      return;
    }
    this.highlightLayer.removeAttribute('data-fading');
  }

  public clearHighlights(): void {
    this.currentHighlights = [];
    this.highlightLayer.replaceChildren();
    this.highlightLayer.removeAttribute('data-fading');
    this.highlightLayer.setAttribute('data-highlight-count', '0');
  }

  public clearAll(): void {
    this.currentIssues = [];
    this.renderedBoxes = [];
    this.underlineLayer.replaceChildren();
    this.underlineLayer.setAttribute('data-issue-count', '0');
    this.clearHighlights();
    this.hideHoverCard();
  }

  public refreshGeometry(): void {
    this.refreshUnderlines();
    this.refreshHighlights();
    if (this.hoveredIssueIndex !== null) {
      const box = this.renderedBoxes.find((b) => b.spanIndex === this.hoveredIssueIndex);
      if (box) {
        this.positionHoverCard(box);
      } else {
        this.hideHoverCard();
      }
    }
  }

  public handlePointerMove(clientX: number, clientY: number): void {
    if (this.isPointerOverCard || this.renderedBoxes.length === 0) {
      return;
    }
    const hit = this.renderedBoxes.find((box) => isPointInsideBox(clientX, clientY, box));
    if (!hit) {
      this.scheduleHoverHide();
      return;
    }
    this.clearHoverHideTimer();
    if (this.hoveredIssueIndex === hit.spanIndex && !this.hoverCard.hidden) {
      return;
    }
    const issue = this.currentIssues[hit.spanIndex];
    if (issue) {
      this.showHoverCard(hit, issue);
    }
  }

  public hideHoverCard(): void {
    this.clearHoverHideTimer();
    this.isPointerOverCard = false;
    this.hoveredIssueIndex = null;
    this.hoverCard.hidden = true;
  }

  public destroy(): void {
    this.clearHoverHideTimer();
    this.highlightLayer.remove();
    this.underlineLayer.remove();
    this.hoverCard.remove();
  }

  private refreshUnderlines(): void {
    if (this.currentIssues.length === 0 || !this.canvasEl.isConnected) {
      this.renderedBoxes = [];
      this.underlineLayer.replaceChildren();
      this.underlineLayer.setAttribute('data-issue-count', '0');
      return;
    }
    const bounds = this.viewportEl.getBoundingClientRect();
    const boxes = measureVisibleSpans(this.canvasEl, bounds, this.currentIssues);
    this.renderedBoxes = boxes;
    const svgs = boxes.map((box) => createUnderlineSvg(box, this.theme, this.doc));
    this.underlineLayer.replaceChildren(...svgs);
    this.underlineLayer.setAttribute('data-issue-count', String(this.currentIssues.length));
  }

  private refreshHighlights(): void {
    if (this.currentHighlights.length === 0 || !this.canvasEl.isConnected) {
      this.highlightLayer.replaceChildren();
      this.highlightLayer.setAttribute('data-highlight-count', '0');
      return;
    }
    const bounds = this.viewportEl.getBoundingClientRect();
    const boxes = measureVisibleSpans(this.canvasEl, bounds, this.currentHighlights);
    const marks = boxes.map((box) => createCorrectionMark(box, this.theme, this.doc));
    this.highlightLayer.replaceChildren(...marks);
    this.highlightLayer.setAttribute('data-highlight-count', String(this.currentHighlights.length));
  }

  private showHoverCard(box: MeasuredOverlayBox, issue: SpellcheckWordSpan): void {
    this.hoveredIssueIndex = box.spanIndex;
    this.hoverCard.style.borderLeftColor = this.theme.underlineColor;

    const children: HTMLElement[] = [];
    const display = resolveIssueDisplayDiff(
      this.sourceText,
      issue.start,
      issue.end,
      issue.suggestion
    );
    if (display.original.trim().length > 0) {
      children.push(buildHoverDiffRow(display, this.theme, this.doc));
    }

    const desc = this.doc.createElement('p');
    desc.className = 'ed-hover-desc';
    desc.textContent = issue.description ?? DEFAULT_HOVER_DESC;
    children.push(desc);

    const footerRow = this.doc.createElement('div');
    footerRow.className = 'ed-hover-footer';
    const hintEl = this.doc.createElement('span');
    hintEl.textContent = this.footerHint;
    footerRow.appendChild(hintEl);

    if (issue.suggestion !== undefined) {
      const applyBtn = this.doc.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'btn-mini';
      applyBtn.textContent = 'Aplicar';
      applyBtn.setAttribute('data-action', 'hover-apply-issue');
      applyBtn.addEventListener('click', () => {
        this.hideHoverCard();
        this.callbacks.onApplyIssue(issue);
      });
      footerRow.appendChild(applyBtn);
    }

    children.push(footerRow);
    this.hoverCard.replaceChildren(...children);
    this.hoverCard.hidden = false;
    this.positionHoverCard(box);
  }

  private positionHoverCard(box: MeasuredOverlayBox): void {
    const measured = this.hoverCard.getBoundingClientRect();
    const width = measured.width > 0 ? measured.width : FALLBACK_HOVER_WIDTH_PX;
    const height = measured.height > 0 ? measured.height : FALLBACK_HOVER_HEIGHT_PX;
    const preferredLeft = box.left + box.width / 2 - width / 2;
    const left = clamp(
      preferredLeft,
      VIEWPORT_MARGIN_PX,
      this.win.innerWidth - width - VIEWPORT_MARGIN_PX
    );
    const aboveTop = box.top - height - HOVER_GAP_PX;
    const belowTop = box.bottom + HOVER_GAP_PX;
    const top =
      aboveTop >= VIEWPORT_MARGIN_PX
        ? aboveTop
        : clamp(belowTop, VIEWPORT_MARGIN_PX, this.win.innerHeight - height - VIEWPORT_MARGIN_PX);

    this.hoverCard.style.left = `${String(Math.round(left))}px`;
    this.hoverCard.style.top = `${String(Math.round(top))}px`;
  }

  private clearHoverHideTimer(): void {
    if (this.hoverHideTimer !== null) {
      clearTimeout(this.hoverHideTimer);
      this.hoverHideTimer = null;
    }
  }

  private scheduleHoverHide(): void {
    if (this.hoverHideTimer !== null || this.hoverCard.hidden) {
      return;
    }
    this.hoverHideTimer = setTimeout(() => {
      this.hoverHideTimer = null;
      if (!this.isPointerOverCard) {
        this.hideHoverCard();
      }
    }, HOVER_CARD_HIDE_DELAY_MS);
  }
}
