import {
  getFontFamilyOption,
  isEditorFontFamily,
  normalizeDocumentTitle,
  normalizeFontSizePt,
  type BlockType,
  type DocumentBlock,
  type DocumentModel,
  type EditorFontFamily,
  type InlineRun,
  type TextAlign,
} from '@/core/editor/document-model';

interface InlineStyleState {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly fontFamily?: EditorFontFamily;
  readonly fontSizePt?: number;
}

const DEFAULT_INLINE_STYLE: InlineStyleState = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
};

const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'blockquote', 'ul', 'ol', 'li']);
const BOLD_TAGS = new Set(['b', 'strong']);
const ITALIC_TAGS = new Set(['i', 'em']);
const STRIKE_TAGS = new Set(['s', 'strike', 'del']);
const BOLD_WEIGHTS = new Set(['bold', '600', '700']);

const SAFE_PASTE_TAGS = new Set([
  'p',
  'div',
  'br',
  'h1',
  'h2',
  'h3',
  'blockquote',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
]);

const DROPPED_PASTE_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'template',
  'noscript',
  'head',
  'meta',
  'link',
]);

function readElementAlign(el: HTMLElement): TextAlign {
  const raw = el.style.textAlign.trim().toLowerCase();
  if (raw === 'center' || raw === 'right' || raw === 'justify') {
    return raw;
  }
  return 'left';
}

function readElementFontFamily(el: HTMLElement): EditorFontFamily | undefined {
  const dataVal = el.getAttribute('data-font-family');
  if (isEditorFontFamily(dataVal)) {
    return dataVal;
  }
  return undefined;
}

function readElementFontSizePt(el: HTMLElement): number | undefined {
  const dataVal = el.getAttribute('data-font-size');
  if (dataVal && dataVal.trim().length > 0) {
    return normalizeFontSizePt(dataVal);
  }
  return undefined;
}

function isElementBold(tag: string, el: HTMLElement): boolean {
  return BOLD_TAGS.has(tag) || BOLD_WEIGHTS.has(el.style.fontWeight);
}

function isElementItalic(tag: string, el: HTMLElement): boolean {
  return ITALIC_TAGS.has(tag) || el.style.fontStyle === 'italic';
}

function isElementUnderlined(tag: string, deco: string): boolean {
  return tag === 'u' || deco.includes('underline');
}

function isElementStrikethrough(tag: string, deco: string): boolean {
  return STRIKE_TAGS.has(tag) || deco.includes('line-through');
}

function mergeInlineStyle(base: InlineStyleState, el: HTMLElement): InlineStyleState {
  const tag = el.tagName.toLowerCase();
  const deco = el.style.textDecorationLine || el.style.textDecoration;
  const fontFamily = readElementFontFamily(el) ?? base.fontFamily;
  const fontSizePt = readElementFontSizePt(el) ?? base.fontSizePt;

  return {
    bold: base.bold || isElementBold(tag, el),
    italic: base.italic || isElementItalic(tag, el),
    underline: base.underline || isElementUnderlined(tag, deco),
    strikethrough: base.strikethrough || isElementStrikethrough(tag, deco),
    ...(fontFamily !== undefined ? { fontFamily } : {}),
    ...(fontSizePt !== undefined ? { fontSizePt } : {}),
  };
}

function hasSameInlineStyle(
  prev: InlineRun | undefined,
  style: InlineStyleState
): prev is InlineRun {
  if (!prev) {
    return false;
  }
  return (
    Boolean(prev.bold) === style.bold &&
    Boolean(prev.italic) === style.italic &&
    Boolean(prev.underline) === style.underline &&
    Boolean(prev.strikethrough) === style.strikethrough &&
    prev.fontFamily === style.fontFamily &&
    prev.fontSizePt === style.fontSizePt
  );
}

function buildInlineRun(text: string, style: InlineStyleState): InlineRun {
  return {
    text,
    ...(style.bold ? { bold: true } : {}),
    ...(style.italic ? { italic: true } : {}),
    ...(style.underline ? { underline: true } : {}),
    ...(style.strikethrough ? { strikethrough: true } : {}),
    ...(style.fontFamily !== undefined ? { fontFamily: style.fontFamily } : {}),
    ...(style.fontSizePt !== undefined ? { fontSizePt: style.fontSizePt } : {}),
  };
}

function pushMergedRun(runs: InlineRun[], text: string, style: InlineStyleState): void {
  if (text.length === 0) {
    return;
  }
  const prev = runs[runs.length - 1];
  if (hasSameInlineStyle(prev, style)) {
    runs[runs.length - 1] = { ...prev, text: `${prev.text}${text}` };
    return;
  }
  runs.push(buildInlineRun(text, style));
}

function hasFollowingMeaningfulSibling(node: Node, stopAt: Node): boolean {
  let current: Node | null = node;
  while (current && current !== stopAt) {
    let sib = current.nextSibling;
    while (sib) {
      if (
        (sib.textContent ?? '').length > 0 ||
        (sib instanceof HTMLElement && sib.tagName === 'BR')
      ) {
        return true;
      }
      sib = sib.nextSibling;
    }
    current = current.parentNode;
  }
  return false;
}

function collectInlineRuns(
  node: Node,
  blockRoot: Node,
  style: InlineStyleState,
  runs: InlineRun[]
): void {
  if (node instanceof Text) {
    pushMergedRun(runs, node.data.replace(/\u200B/g, ''), style);
    return;
  }
  if (!(node instanceof HTMLElement)) {
    return;
  }
  const tag = node.tagName.toLowerCase();
  if (tag === 'br') {
    if (hasFollowingMeaningfulSibling(node, blockRoot)) {
      pushMergedRun(runs, '\n', style);
    }
    return;
  }
  const nextStyle = mergeInlineStyle(style, node);
  for (const child of Array.from(node.childNodes)) {
    collectInlineRuns(child, blockRoot, nextStyle, runs);
  }
}

function mapTagToBlockType(tag: string): BlockType {
  if (tag === 'h1') {
    return 'heading1';
  }
  if (tag === 'h2') {
    return 'heading2';
  }
  if (tag === 'h3') {
    return 'heading3';
  }
  if (tag === 'blockquote') {
    return 'blockquote';
  }
  return 'paragraph';
}

function appendListBlocks(listEl: HTMLElement, blocks: DocumentBlock[]): void {
  const itemType: BlockType =
    listEl.tagName.toLowerCase() === 'ol' ? 'ordered-item' : 'bullet-item';
  for (const child of Array.from(listEl.children)) {
    if (!(child instanceof HTMLElement) || child.tagName.toLowerCase() !== 'li') {
      continue;
    }
    const runs: InlineRun[] = [];
    collectInlineRuns(child, child, DEFAULT_INLINE_STYLE, runs);
    blocks.push({ type: itemType, align: readElementAlign(child), runs });
  }
}

function flushPendingInlineRuns(pending: InlineRun[], blocks: DocumentBlock[]): void {
  if (pending.length === 0) {
    return;
  }
  blocks.push({ type: 'paragraph', align: 'left', runs: [...pending] });
  pending.length = 0;
}

function collectBlocksFromContainer(container: HTMLElement, blocks: DocumentBlock[]): void {
  const pendingInline: InlineRun[] = [];

  for (const child of Array.from(container.childNodes)) {
    if (child instanceof HTMLElement) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        flushPendingInlineRuns(pendingInline, blocks);
        appendListBlocks(child, blocks);
        continue;
      }
      if (BLOCK_TAGS.has(tag)) {
        flushPendingInlineRuns(pendingInline, blocks);
        const runs: InlineRun[] = [];
        collectInlineRuns(child, child, DEFAULT_INLINE_STYLE, runs);
        blocks.push({ type: mapTagToBlockType(tag), align: readElementAlign(child), runs });
        continue;
      }
    }
    collectInlineRuns(child, container, DEFAULT_INLINE_STYLE, pendingInline);
  }

  flushPendingInlineRuns(pendingInline, blocks);
}

export function extractDocumentModel(
  canvas: HTMLElement,
  meta: {
    readonly title: string;
    readonly fontFamily: EditorFontFamily;
    readonly fontSizePt: number;
  }
): DocumentModel {
  const blocks: DocumentBlock[] = [];
  collectBlocksFromContainer(canvas, blocks);
  return {
    title: normalizeDocumentTitle(meta.title),
    fontFamily: meta.fontFamily,
    fontSizePt: normalizeFontSizePt(meta.fontSizePt),
    blocks: blocks.length > 0 ? blocks : [{ type: 'paragraph', align: 'left', runs: [] }],
  };
}

export function ensureInitialParagraph(canvas: HTMLElement, doc: Document = document): void {
  if (canvas.childNodes.length > 0) {
    return;
  }
  const p = doc.createElement('p');
  p.appendChild(doc.createElement('br'));
  canvas.appendChild(p);
}

export function populateCanvasFromPlainText(
  canvas: HTMLElement,
  text: string,
  doc: Document = document
): void {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized.length === 0) {
    canvas.replaceChildren();
    ensureInitialParagraph(canvas, doc);
    return;
  }

  const lines = normalized.split('\n');
  const fragment = doc.createDocumentFragment();
  for (const line of lines) {
    const p = doc.createElement('p');
    if (line.length === 0) {
      p.appendChild(doc.createElement('br'));
    } else {
      p.appendChild(doc.createTextNode(line));
    }
    fragment.appendChild(p);
  }
  canvas.replaceChildren(fragment);
}

function buildTextLinesFragment(text: string, doc: Document): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const parts = text.split('\n');
  for (let i = 0; i < parts.length; i += 1) {
    if (i > 0) {
      frag.appendChild(doc.createElement('br'));
    }
    const piece = parts[i] ?? '';
    if (piece.length > 0) {
      frag.appendChild(doc.createTextNode(piece));
    }
  }
  return frag;
}

function wrapInlineNode(inner: Node, tagName: string, doc: Document): HTMLElement {
  const el = doc.createElement(tagName);
  el.appendChild(inner);
  return el;
}

function buildRunDomNode(run: InlineRun, doc: Document): Node {
  let node: Node = buildTextLinesFragment(run.text, doc);
  if (run.bold) {
    node = wrapInlineNode(node, 'strong', doc);
  }
  if (run.italic) {
    node = wrapInlineNode(node, 'em', doc);
  }
  if (run.underline) {
    node = wrapInlineNode(node, 'u', doc);
  }
  if (run.strikethrough) {
    node = wrapInlineNode(node, 's', doc);
  }
  if (run.fontFamily !== undefined || run.fontSizePt !== undefined) {
    const span = doc.createElement('span');
    if (run.fontFamily !== undefined) {
      span.setAttribute('data-font-family', run.fontFamily);
      span.style.fontFamily = getFontFamilyOption(run.fontFamily).cssStack;
    }
    if (run.fontSizePt !== undefined) {
      const size = normalizeFontSizePt(run.fontSizePt);
      span.setAttribute('data-font-size', String(size));
      span.style.fontSize = `${String(size)}pt`;
    }
    span.appendChild(node);
    return span;
  }
  return node;
}

function createStyledBlockElement(block: DocumentBlock, tag: string, doc: Document): HTMLElement {
  const el = doc.createElement(tag);
  if (block.align !== 'left') {
    el.style.textAlign = block.align;
  }
  if (block.runs.length === 0) {
    el.appendChild(doc.createElement('br'));
    return el;
  }
  for (const run of block.runs) {
    el.appendChild(buildRunDomNode(run, doc));
  }
  return el;
}

function mapBlockTypeToTag(type: BlockType): string {
  if (type === 'heading1') {
    return 'h1';
  }
  if (type === 'heading2') {
    return 'h2';
  }
  if (type === 'heading3') {
    return 'h3';
  }
  if (type === 'blockquote') {
    return 'blockquote';
  }
  return 'p';
}

export function renderDocumentModelToCanvas(
  canvas: HTMLElement,
  model: DocumentModel,
  doc: Document = document
): void {
  const fragment = doc.createDocumentFragment();
  let activeList: HTMLUListElement | HTMLOListElement | null = null;
  let activeListType: 'bullet-item' | 'ordered-item' | null = null;

  for (const block of model.blocks) {
    if (block.type === 'bullet-item' || block.type === 'ordered-item') {
      if (!activeList || activeListType !== block.type) {
        activeList = doc.createElement(block.type === 'bullet-item' ? 'ul' : 'ol');
        activeListType = block.type;
        fragment.appendChild(activeList);
      }
      activeList.appendChild(createStyledBlockElement(block, 'li', doc));
      continue;
    }
    activeList = null;
    activeListType = null;
    fragment.appendChild(createStyledBlockElement(block, mapBlockTypeToTag(block.type), doc));
  }

  canvas.replaceChildren(fragment);
  ensureInitialParagraph(canvas, doc);
}

export function applyInlineFontStyleToRange(
  canvas: HTMLElement,
  range: Range,
  style: { readonly fontFamily?: EditorFontFamily; readonly fontSizePt?: number },
  doc: Document = document
): boolean {
  if (
    range.collapsed ||
    !canvas.contains(range.startContainer) ||
    !canvas.contains(range.endContainer)
  ) {
    return false;
  }
  const span = doc.createElement('span');
  if (style.fontFamily !== undefined) {
    span.setAttribute('data-font-family', style.fontFamily);
    span.style.fontFamily = getFontFamilyOption(style.fontFamily).cssStack;
  }
  if (style.fontSizePt !== undefined) {
    const size = normalizeFontSizePt(style.fontSizePt);
    span.setAttribute('data-font-size', String(size));
    span.style.fontSize = `${String(size)}pt`;
  }
  const extracted = range.extractContents();
  span.appendChild(extracted);
  range.insertNode(span);

  const sel = doc.defaultView?.getSelection();
  if (sel) {
    const updated = doc.createRange();
    updated.selectNodeContents(span);
    sel.removeAllRanges();
    sel.addRange(updated);
  }
  return true;
}

function resolveCaretElement(canvas: HTMLElement, win: Window): HTMLElement | null {
  const anchor = win.getSelection()?.anchorNode ?? null;
  if (!anchor || !canvas.contains(anchor)) {
    return null;
  }
  return anchor instanceof HTMLElement ? anchor : anchor.parentElement;
}

export function readInlineFontStyleAtCaret(
  canvas: HTMLElement,
  win: Window,
  defaults: { readonly fontFamily: EditorFontFamily; readonly fontSizePt: number }
): { readonly fontFamily: EditorFontFamily; readonly fontSizePt: number } {
  let current = resolveCaretElement(canvas, win);
  let foundFamily: EditorFontFamily | undefined;
  let foundSize: number | undefined;

  while (current && current !== canvas) {
    foundFamily ??= readElementFontFamily(current);
    foundSize ??= readElementFontSizePt(current);
    if (foundFamily !== undefined && foundSize !== undefined) {
      break;
    }
    current = current.parentElement;
  }

  return {
    fontFamily: foundFamily ?? defaults.fontFamily,
    fontSizePt: foundSize ?? defaults.fontSizePt,
  };
}

function normalizePastedTag(rawTag: string): string {
  if (rawTag === 'b') {
    return 'strong';
  }
  if (rawTag === 'i') {
    return 'em';
  }
  if (rawTag === 'strike' || rawTag === 'del') {
    return 's';
  }
  if (rawTag === 'div') {
    return 'p';
  }
  return rawTag;
}

function sanitizeNodeInto(source: Node, targetParent: Node, doc: Document): void {
  if (source.nodeType === Node.TEXT_NODE) {
    const value = source.nodeValue ?? '';
    if (value.length > 0) {
      targetParent.appendChild(doc.createTextNode(value));
    }
    return;
  }
  if (source.nodeType !== Node.ELEMENT_NODE) {
    return;
  }
  const tag = source.nodeName.toLowerCase();
  if (DROPPED_PASTE_SUBTREE_TAGS.has(tag)) {
    return;
  }
  if (SAFE_PASTE_TAGS.has(tag)) {
    const cleanEl = doc.createElement(normalizePastedTag(tag));
    for (const child of Array.from(source.childNodes)) {
      sanitizeNodeInto(child, cleanEl, doc);
    }
    targetParent.appendChild(cleanEl);
    return;
  }
  for (const child of Array.from(source.childNodes)) {
    sanitizeNodeInto(child, targetParent, doc);
  }
}

export function sanitizeHtmlToFragment(
  rawHtml: string,
  doc: Document = document
): DocumentFragment {
  const parser = new DOMParser();
  const inertDoc = parser.parseFromString(rawHtml, 'text/html');
  const fragment = doc.createDocumentFragment();
  for (const child of Array.from(inertDoc.body.childNodes)) {
    sanitizeNodeInto(child, fragment, doc);
  }
  return fragment;
}
