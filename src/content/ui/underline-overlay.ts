import {
  COLOR_VISION_THEMES,
  type ColorVisionProfile,
  type UnderlineTheme,
} from '@/shared/constants';
import type { SpellcheckWordSpan } from '@/shared/messages';
import type { EditableFieldElement } from '@/content/field-detector';
import {
  collectEditableSegments,
  isFormTextControl,
  locateEditableTextPosition,
} from '@/content/field-snapshot';

const SVG_NS = 'http://www.w3.org/2000/svg';
const UNDERLINE_SVG_HEIGHT_PX = 4;
const UNDERLINE_VERTICAL_OFFSET_PX = 1;
const MAX_RENDERED_RECTS = 200;
const HIT_HORIZONTAL_PADDING_PX = 2;
const HIT_TOP_PADDING_PX = 2;
const HIT_BOTTOM_PADDING_PX = 5;

const MIRROR_STYLE_PROPS: readonly string[] = [
  'boxSizing',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'letterSpacing',
  'wordSpacing',
  'lineHeight',
  'textTransform',
  'textIndent',
  'textAlign',
  'direction',
  'tabSize',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStyle',
];

export interface ViewportTextBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly bottom: number;
}

interface MeasuredSpanBox extends ViewportTextBox {
  readonly spanIndex: number;
}

export interface IssueHitResult {
  readonly issueIndex: number;
  readonly issue: SpellcheckWordSpan;
  readonly rect: ViewportTextBox;
}

export interface OverlayRenderOptions {
  readonly contentVersion?: number;
  readonly fieldRect?: DOMRectReadOnly;
}

interface LayerGeometrySnapshot {
  readonly field: EditableFieldElement;
  readonly anchorLeft: number;
  readonly anchorTop: number;
  readonly width: number;
  readonly height: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly spansRef: readonly SpellcheckWordSpan[];
  readonly profile: ColorVisionProfile;
  readonly contentVersion: number;
}

function clipBoxToBounds(
  rect: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>,
  bounds: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>,
  spanIndex: number
): MeasuredSpanBox | null {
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

function collectBoxesFromRange(
  range: Range,
  bounds: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>,
  spanIndex: number,
  target: MeasuredSpanBox[]
): void {
  const clientRects = range.getClientRects();
  for (const rect of Array.from(clientRects)) {
    const clipped = clipBoxToBounds(rect, bounds, spanIndex);
    if (clipped) {
      target.push(clipped);
      if (target.length >= MAX_RENDERED_RECTS) {
        return;
      }
    }
  }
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

function createStraightUnderlineSvg(
  box: MeasuredSpanBox,
  theme: UnderlineTheme,
  doc: Document
): SVGSVGElement {
  const width = Math.max(4, Math.round(box.width));
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pt-underline-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(UNDERLINE_SVG_HEIGHT_PX));
  svg.setAttribute('viewBox', `0 0 ${String(width)} ${String(UNDERLINE_SVG_HEIGHT_PX)}`);
  svg.setAttribute('data-issue-index', String(box.spanIndex));
  svg.setAttribute('data-underline-profile', theme.profile);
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

function createHighlightMark(
  box: ViewportTextBox,
  theme: UnderlineTheme,
  doc: Document
): HTMLDivElement {
  const mark = doc.createElement('div');
  mark.className = 'pt-correction-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.setAttribute('data-highlight-profile', theme.profile);
  mark.setAttribute('data-highlight-bg', theme.highlightBg);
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

function syncMirrorComputedStyles(
  mirror: HTMLDivElement,
  field: HTMLInputElement | HTMLTextAreaElement,
  win: Window
): void {
  const computed = win.getComputedStyle(field);
  for (const prop of MIRROR_STYLE_PROPS) {
    const val: unknown = Reflect.get(computed, prop);
    if (typeof val === 'string') {
      Reflect.set(mirror.style, prop, val);
    }
  }
  const isTextarea = field.tagName.toLowerCase() === 'textarea';
  mirror.style.whiteSpace = isTextarea ? 'pre-wrap' : 'pre';
  mirror.style.wordBreak = isTextarea ? 'break-word' : 'normal';
  mirror.style.overflowWrap = isTextarea ? 'break-word' : 'normal';
}

function syncMirrorGeometry(
  mirror: HTMLDivElement,
  field: HTMLInputElement | HTMLTextAreaElement,
  rect: DOMRectReadOnly
): void {
  mirror.style.width = `${String(rect.width)}px`;
  mirror.style.height = `${String(rect.height)}px`;
  mirror.style.left = `${String(rect.left - field.scrollLeft)}px`;
  mirror.style.top = `${String(rect.top - field.scrollTop)}px`;
}

function canReuseLayerGeometry(
  geo: LayerGeometrySnapshot | null,
  field: EditableFieldElement,
  fieldRect: DOMRectReadOnly,
  spans: readonly SpellcheckWordSpan[],
  profile: ColorVisionProfile,
  contentVersion: number
): geo is LayerGeometrySnapshot {
  if (!geo) {
    return false;
  }
  return (
    geo.field === field &&
    geo.spansRef === spans &&
    geo.profile === profile &&
    geo.contentVersion === contentVersion &&
    geo.width === Math.round(fieldRect.width) &&
    geo.height === Math.round(fieldRect.height) &&
    geo.scrollLeft === Math.round(field.scrollLeft) &&
    geo.scrollTop === Math.round(field.scrollTop)
  );
}

function createLayerGeometrySnapshot(
  field: EditableFieldElement,
  fieldRect: DOMRectReadOnly,
  spans: readonly SpellcheckWordSpan[],
  profile: ColorVisionProfile,
  contentVersion: number
): LayerGeometrySnapshot {
  return {
    field,
    anchorLeft: fieldRect.left,
    anchorTop: fieldRect.top,
    width: Math.round(fieldRect.width),
    height: Math.round(fieldRect.height),
    scrollLeft: Math.round(field.scrollLeft),
    scrollTop: Math.round(field.scrollTop),
    spansRef: spans,
    profile,
    contentVersion,
  };
}

function applyLayerTranslation(
  layer: HTMLDivElement,
  geo: LayerGeometrySnapshot,
  fieldRect: DOMRectReadOnly
): { readonly dx: number; readonly dy: number } {
  const dx = Math.round(fieldRect.left - geo.anchorLeft);
  const dy = Math.round(fieldRect.top - geo.anchorTop);
  layer.style.transform =
    dx === 0 && dy === 0 ? '' : `translate3d(${String(dx)}px, ${String(dy)}px, 0)`;
  return { dx, dy };
}

function translateViewportBox(box: ViewportTextBox, dx: number, dy: number): ViewportTextBox {
  return {
    left: box.left + dx,
    top: box.top + dy,
    width: box.width,
    height: box.height,
    bottom: box.bottom + dy,
  };
}

function isPointWithinBox(localX: number, localY: number, box: ViewportTextBox): boolean {
  return (
    localX >= box.left - HIT_HORIZONTAL_PADDING_PX &&
    localX <= box.left + box.width + HIT_HORIZONTAL_PADDING_PX &&
    localY >= box.top - HIT_TOP_PADDING_PX &&
    localY <= box.bottom + HIT_BOTTOM_PADDING_PX
  );
}

export class UnderlineOverlay {
  public readonly element: HTMLDivElement;
  public readonly highlightLayer: HTMLDivElement;
  private readonly mirrorEl: HTMLDivElement;
  private readonly doc: Document;
  private readonly win: Window;
  private theme: UnderlineTheme = COLOR_VISION_THEMES.default;
  private underlineGeo: LayerGeometrySnapshot | null = null;
  private highlightGeo: LayerGeometrySnapshot | null = null;
  private renderedBoxes: readonly MeasuredSpanBox[] = [];
  private renderedIssues: readonly SpellcheckWordSpan[] = [];
  private underlineTranslateDx = 0;
  private underlineTranslateDy = 0;
  private lastMirrorField: HTMLInputElement | HTMLTextAreaElement | null = null;
  private lastMirrorWidth = -1;
  private lastMirrorHeight = -1;

  constructor(parent: HTMLElement, doc: Document = document, win: Window = window) {
    this.doc = doc;
    this.win = win;

    this.highlightLayer = doc.createElement('div');
    this.highlightLayer.className = 'pt-highlight-layer';
    this.highlightLayer.setAttribute('data-plain-text-highlights', 'true');
    this.highlightLayer.setAttribute('data-color-profile', this.theme.profile);
    this.highlightLayer.setAttribute('data-highlight-count', '0');

    this.element = doc.createElement('div');
    this.element.className = 'pt-underline-layer';
    this.element.setAttribute('data-plain-text-underlines', 'true');
    this.element.setAttribute('data-color-profile', this.theme.profile);
    this.element.setAttribute('data-issue-count', '0');

    this.mirrorEl = doc.createElement('div');
    this.mirrorEl.className = 'pt-mirror';
    this.mirrorEl.setAttribute('aria-hidden', 'true');

    parent.appendChild(this.highlightLayer);
    parent.appendChild(this.element);
    parent.appendChild(this.mirrorEl);
  }

  public setColorVisionProfile(profile: ColorVisionProfile): void {
    this.theme = COLOR_VISION_THEMES[profile];
    this.element.setAttribute('data-color-profile', this.theme.profile);
    this.highlightLayer.setAttribute('data-color-profile', this.theme.profile);
  }

  public getTheme(): UnderlineTheme {
    return this.theme;
  }

  public clear(): void {
    this.underlineGeo = null;
    this.renderedBoxes = [];
    this.renderedIssues = [];
    this.underlineTranslateDx = 0;
    this.underlineTranslateDy = 0;
    this.lastMirrorField = null;
    this.element.style.transform = '';
    this.element.replaceChildren();
    this.element.setAttribute('data-issue-count', '0');
    this.mirrorEl.textContent = '';
  }

  public hitTestIssueAtPoint(clientX: number, clientY: number): IssueHitResult | null {
    if (this.renderedBoxes.length === 0 || this.renderedIssues.length === 0) {
      return null;
    }
    const localX = clientX - this.underlineTranslateDx;
    const localY = clientY - this.underlineTranslateDy;
    for (const box of this.renderedBoxes) {
      if (!isPointWithinBox(localX, localY, box)) {
        continue;
      }
      const issue = this.renderedIssues[box.spanIndex];
      if (!issue) {
        continue;
      }
      return {
        issueIndex: box.spanIndex,
        issue,
        rect: translateViewportBox(box, this.underlineTranslateDx, this.underlineTranslateDy),
      };
    }
    return null;
  }

  public getIssueAnchorRect(issueIndex: number): ViewportTextBox | null {
    const box = this.renderedBoxes.find((candidate) => candidate.spanIndex === issueIndex);
    if (!box) {
      return null;
    }
    return translateViewportBox(box, this.underlineTranslateDx, this.underlineTranslateDy);
  }

  public clearHighlights(): void {
    this.highlightGeo = null;
    this.highlightLayer.style.transform = '';
    this.highlightLayer.replaceChildren();
    this.highlightLayer.removeAttribute('data-fading');
    this.highlightLayer.setAttribute('data-highlight-count', '0');
  }

  public setHighlightsFading(fading: boolean): void {
    if (fading) {
      this.highlightLayer.setAttribute('data-fading', 'true');
      return;
    }
    this.highlightLayer.removeAttribute('data-fading');
  }

  public render(
    field: EditableFieldElement,
    issues: readonly SpellcheckWordSpan[],
    options?: OverlayRenderOptions
  ): void {
    if (issues.length === 0 || !field.isConnected) {
      this.clear();
      return;
    }

    const fieldRect = options?.fieldRect ?? field.getBoundingClientRect();
    const contentVersion = options?.contentVersion ?? -1;
    if (
      canReuseLayerGeometry(
        this.underlineGeo,
        field,
        fieldRect,
        issues,
        this.theme.profile,
        contentVersion
      )
    ) {
      const shift = applyLayerTranslation(this.element, this.underlineGeo, fieldRect);
      this.underlineTranslateDx = shift.dx;
      this.underlineTranslateDy = shift.dy;
      return;
    }

    this.element.style.transform = '';
    this.underlineTranslateDx = 0;
    this.underlineTranslateDy = 0;
    const boxes = this.measureFieldSpanBoxes(field, fieldRect, issues);
    this.renderedBoxes = boxes;
    this.renderedIssues = issues;
    const nodes = boxes.map((box) => createStraightUnderlineSvg(box, this.theme, this.doc));
    this.element.replaceChildren(...nodes);
    this.element.setAttribute('data-color-profile', this.theme.profile);
    this.element.setAttribute('data-issue-count', String(issues.length));
    this.underlineGeo = createLayerGeometrySnapshot(
      field,
      fieldRect,
      issues,
      this.theme.profile,
      contentVersion
    );
  }

  public renderHighlights(
    field: EditableFieldElement,
    spans: readonly SpellcheckWordSpan[],
    options?: OverlayRenderOptions
  ): void {
    if (spans.length === 0 || !field.isConnected) {
      this.clearHighlights();
      return;
    }

    const fieldRect = options?.fieldRect ?? field.getBoundingClientRect();
    const contentVersion = options?.contentVersion ?? -1;
    if (
      canReuseLayerGeometry(
        this.highlightGeo,
        field,
        fieldRect,
        spans,
        this.theme.profile,
        contentVersion
      )
    ) {
      applyLayerTranslation(this.highlightLayer, this.highlightGeo, fieldRect);
      return;
    }

    this.highlightLayer.style.transform = '';
    const boxes = this.measureFieldSpanBoxes(field, fieldRect, spans);
    const nodes = boxes.map((box) => createHighlightMark(box, this.theme, this.doc));
    this.highlightLayer.replaceChildren(...nodes);
    this.highlightLayer.setAttribute('data-color-profile', this.theme.profile);
    this.highlightLayer.setAttribute('data-highlight-count', String(spans.length));
    this.highlightGeo = createLayerGeometrySnapshot(
      field,
      fieldRect,
      spans,
      this.theme.profile,
      contentVersion
    );
  }

  private measureFieldSpanBoxes(
    field: EditableFieldElement,
    fieldRect: DOMRectReadOnly,
    spans: readonly SpellcheckWordSpan[]
  ): MeasuredSpanBox[] {
    if (fieldRect.width <= 0 || fieldRect.height <= 0) {
      return [];
    }
    return isFormTextControl(field)
      ? this.measureFormFieldBoxes(field, fieldRect, spans)
      : this.measureContentEditableBoxes(field, fieldRect, spans);
  }

  private measureContentEditableBoxes(
    field: HTMLElement,
    fieldRect: DOMRectReadOnly,
    spans: readonly SpellcheckWordSpan[]
  ): MeasuredSpanBox[] {
    const segments = collectEditableSegments(field);
    const boxes: MeasuredSpanBox[] = [];

    for (let idx = 0; idx < spans.length; idx += 1) {
      const span = spans[idx];
      if (!span) {
        continue;
      }
      const startPos = locateEditableTextPosition(segments, span.start);
      const endPos = locateEditableTextPosition(segments, span.end);
      if (!startPos || !endPos) {
        continue;
      }
      const range = this.doc.createRange();
      range.setStart(startPos.node, startPos.localOffset);
      range.setEnd(endPos.node, endPos.localOffset);
      collectBoxesFromRange(range, fieldRect, idx, boxes);
      if (boxes.length >= MAX_RENDERED_RECTS) {
        break;
      }
    }
    return boxes;
  }

  private collectFormTextBoxes(
    textNode: Text,
    fieldRect: DOMRectReadOnly,
    spans: readonly SpellcheckWordSpan[]
  ): MeasuredSpanBox[] {
    const boxes: MeasuredSpanBox[] = [];
    const maxLen = textNode.data.length;
    for (let idx = 0; idx < spans.length; idx += 1) {
      const span = spans[idx];
      if (!span || span.start < 0 || span.end > maxLen || span.end <= span.start) {
        continue;
      }
      const range = this.doc.createRange();
      range.setStart(textNode, span.start);
      range.setEnd(textNode, span.end);
      collectBoxesFromRange(range, fieldRect, idx, boxes);
      if (boxes.length >= MAX_RENDERED_RECTS) {
        break;
      }
    }
    return boxes;
  }

  private measureFormFieldBoxes(
    field: HTMLInputElement | HTMLTextAreaElement,
    fieldRect: DOMRectReadOnly,
    spans: readonly SpellcheckWordSpan[]
  ): MeasuredSpanBox[] {
    const roundedWidth = Math.round(fieldRect.width);
    const roundedHeight = Math.round(fieldRect.height);
    if (
      this.lastMirrorField !== field ||
      this.lastMirrorWidth !== roundedWidth ||
      this.lastMirrorHeight !== roundedHeight
    ) {
      syncMirrorComputedStyles(this.mirrorEl, field, this.win);
      this.lastMirrorField = field;
      this.lastMirrorWidth = roundedWidth;
      this.lastMirrorHeight = roundedHeight;
    }
    syncMirrorGeometry(this.mirrorEl, field, fieldRect);
    this.mirrorEl.textContent = field.value;
    const textNode = this.mirrorEl.firstChild;
    const boxes =
      textNode instanceof Text ? this.collectFormTextBoxes(textNode, fieldRect, spans) : [];

    // Nunca manter o texto do usuário retido no DOM auxiliar após medir
    this.mirrorEl.textContent = '';
    return boxes;
  }
}
