import { normalizeComparableText } from '@/core/text/text-normalization';
import type { EditableFieldElement } from '@/content/field-detector';

const EXCLUDED_CONTENTEDITABLE_ANCESTORS = 'code, pre, [contenteditable="false"]';
const BLOCK_ELEMENT_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'section',
  'table',
  'tr',
  'ul',
]);

export interface FormFieldSnapshot {
  readonly kind: 'form';
  readonly fullText: string;
  readonly targetText: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly hasSelection: boolean;
}

export interface ContentEditableSnapshot {
  readonly kind: 'contenteditable';
  readonly fullText: string;
  readonly targetText: string;
  readonly hasSelection: boolean;
  readonly savedRange: Range | null;
}

export type FieldSnapshot = FormFieldSnapshot | ContentEditableSnapshot;

export type EditableSegment =
  | { readonly kind: 'text'; readonly node: Text; readonly start: number; readonly end: number }
  | { readonly kind: 'break'; readonly start: number; readonly end: number };

export function isFormTextControl(
  el: EditableFieldElement
): el is HTMLInputElement | HTMLTextAreaElement {
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea';
}

function isInsideExcludedNode(node: Node, root: HTMLElement): boolean {
  let parent = node instanceof Element ? node : node.parentElement;
  while (parent && parent !== root) {
    if (parent.matches(EXCLUDED_CONTENTEDITABLE_ANCESTORS)) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function findClosestBlockAncestor(node: Node, root: HTMLElement): HTMLElement {
  let current = node.parentElement;
  while (current && current !== root) {
    if (BLOCK_ELEMENT_TAGS.has(current.tagName.toLowerCase())) {
      return current;
    }
    current = current.parentElement;
  }
  return root;
}

interface SegmentCollectorState {
  readonly segments: EditableSegment[];
  offset: number;
  lastBlock: HTMLElement | null;
}

function pushBreakSegment(state: SegmentCollectorState): void {
  state.segments.push({ kind: 'break', start: state.offset, end: state.offset + 1 });
  state.offset += 1;
}

function emitBlockTransitionIfNeeded(block: HTMLElement, state: SegmentCollectorState): void {
  if (state.lastBlock !== null && state.lastBlock !== block && state.segments.length > 0) {
    pushBreakSegment(state);
  }
}

function nodeContainsMeaningfulContent(node: Node, root: HTMLElement): boolean {
  if (node !== root && isInsideExcludedNode(node, root)) {
    return false;
  }
  if (node instanceof Text) {
    return node.data.length > 0;
  }
  if (node instanceof HTMLElement && node.tagName.toLowerCase() === 'br') {
    return true;
  }
  for (const child of Array.from(node.childNodes)) {
    if (nodeContainsMeaningfulContent(child, root)) {
      return true;
    }
  }
  return false;
}

function hasFollowingContentInBlock(
  brNode: HTMLElement,
  block: HTMLElement,
  root: HTMLElement
): boolean {
  let current: Node | null = brNode;
  while (current && current !== block) {
    let sibling = current.nextSibling;
    while (sibling) {
      if (nodeContainsMeaningfulContent(sibling, root)) {
        return true;
      }
      sibling = sibling.nextSibling;
    }
    current = current.parentNode;
  }
  return false;
}

function isSoleEmptyBlockPlaceholderBr(
  brNode: HTMLElement,
  block: HTMLElement,
  root: HTMLElement
): boolean {
  if (block === root) {
    return false;
  }
  let hasPriorContent = false;
  let current: Node | null = brNode;
  while (current && current !== block) {
    let sibling = current.previousSibling;
    while (sibling) {
      if (nodeContainsMeaningfulContent(sibling, root)) {
        hasPriorContent = true;
        break;
      }
      sibling = sibling.previousSibling;
    }
    if (hasPriorContent) {
      break;
    }
    current = current.parentNode;
  }
  return !hasPriorContent && !hasFollowingContentInBlock(brNode, block, root);
}

function appendTextNodeSegment(node: Text, root: HTMLElement, state: SegmentCollectorState): void {
  const len = node.data.length;
  if (len === 0) {
    return;
  }
  const block = findClosestBlockAncestor(node, root);
  emitBlockTransitionIfNeeded(block, state);
  state.segments.push({ kind: 'text', node, start: state.offset, end: state.offset + len });
  state.offset += len;
  state.lastBlock = block;
}

function appendBrSegment(
  brNode: HTMLElement,
  root: HTMLElement,
  state: SegmentCollectorState
): void {
  const block = findClosestBlockAncestor(brNode, root);
  if (isSoleEmptyBlockPlaceholderBr(brNode, block, root)) {
    // Em <p>A</p><p><br></p><p>B</p> (Lexical/WhatsApp Web), o <p><br></p> é uma linha vazia:
    // emite 1 quebra na transição de bloco e atualiza lastBlock para gerar a 2ª quebra no próximo bloco
    if (state.lastBlock !== null && state.lastBlock !== block && state.segments.length > 0) {
      pushBreakSegment(state);
      state.lastBlock = block;
    }
    return;
  }
  emitBlockTransitionIfNeeded(block, state);
  // <br> terminal dentro de um bloco já preenchido (<p>Texto<br></p>) é apenas sentinela visual do browser
  if (block !== root && !hasFollowingContentInBlock(brNode, block, root)) {
    state.lastBlock = block;
    return;
  }
  pushBreakSegment(state);
  state.lastBlock = block;
}

function walkEditableNode(node: Node, root: HTMLElement, state: SegmentCollectorState): void {
  if (node !== root && isInsideExcludedNode(node, root)) {
    return;
  }
  if (node instanceof Text) {
    appendTextNodeSegment(node, root, state);
    return;
  }
  if (node instanceof HTMLElement && node.tagName.toLowerCase() === 'br') {
    appendBrSegment(node, root, state);
    return;
  }
  for (const child of Array.from(node.childNodes)) {
    walkEditableNode(child, root, state);
  }
}

export interface EditableTextPosition {
  readonly node: Text;
  readonly localOffset: number;
}

function resolveSegmentTextPosition(
  segments: readonly EditableSegment[],
  index: number,
  globalOffset: number
): EditableTextPosition | null {
  const seg = segments[index];
  if (!seg) {
    return null;
  }
  if (seg.kind === 'text') {
    return { node: seg.node, localOffset: globalOffset - seg.start };
  }
  const prev = segments[index - 1];
  if (prev?.kind === 'text' && globalOffset === prev.end) {
    return { node: prev.node, localOffset: prev.end - prev.start };
  }
  const next = segments[index + 1];
  if (next?.kind === 'text' && globalOffset === next.start) {
    return { node: next.node, localOffset: 0 };
  }
  return null;
}

export function locateEditableTextPosition(
  segments: readonly EditableSegment[],
  globalOffset: number
): EditableTextPosition | null {
  let low = 0;
  let high = segments.length - 1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const seg = segments[mid];
    if (!seg) {
      break;
    }
    if (globalOffset < seg.start) {
      high = mid - 1;
    } else if (globalOffset > seg.end) {
      low = mid + 1;
    } else {
      return resolveSegmentTextPosition(segments, mid, globalOffset);
    }
  }
  return null;
}

export function collectEditableSegments(root: HTMLElement): EditableSegment[] {
  const state: SegmentCollectorState = { segments: [], offset: 0, lastBlock: null };
  walkEditableNode(root, root, state);
  return state.segments;
}

export function readContentEditableText(root: HTMLElement): string {
  const segments = collectEditableSegments(root);
  if (segments.length === 0) {
    return root.textContent;
  }
  return segments.map((seg) => (seg.kind === 'break' ? '\n' : seg.node.data)).join('');
}

function isSelectionObject(value: unknown): value is Selection {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    typeof Reflect.get(value, 'rangeCount') === 'number' &&
    typeof Reflect.get(value, 'getRangeAt') === 'function' &&
    typeof Reflect.get(value, 'removeAllRanges') === 'function' &&
    typeof Reflect.get(value, 'addRange') === 'function'
  );
}

export function getSelectionForNode(root: HTMLElement): Selection | null {
  const rootNode = root.getRootNode();
  if (rootNode instanceof ShadowRoot) {
    const shadowGetSelection: unknown = Reflect.get(rootNode, 'getSelection');
    if (typeof shadowGetSelection === 'function') {
      const shadowSel: unknown = Reflect.apply(shadowGetSelection, rootNode, []);
      if (isSelectionObject(shadowSel)) {
        return shadowSel;
      }
    }
  }
  return root.ownerDocument.defaultView?.getSelection() ?? null;
}

function extractSelectionInsideRoot(root: HTMLElement): Range | null {
  const selection = getSelectionForNode(root);
  if (!selection || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (range.collapsed) {
    return null;
  }
  const isInside = root.contains(range.startContainer) && root.contains(range.endContainer);
  return isInside ? range.cloneRange() : null;
}

export function captureFieldSnapshot(field: EditableFieldElement): FieldSnapshot {
  if (isFormTextControl(field)) {
    const fullText = field.value;
    const rawStart = field.selectionStart ?? fullText.length;
    const rawEnd = field.selectionEnd ?? rawStart;
    const selectionStart = Math.min(rawStart, rawEnd);
    const selectionEnd = Math.max(rawStart, rawEnd);
    const hasSelection = selectionEnd > selectionStart;
    const targetText = hasSelection ? fullText.slice(selectionStart, selectionEnd) : fullText;

    return {
      kind: 'form',
      fullText,
      targetText,
      selectionStart,
      selectionEnd,
      hasSelection,
    };
  }

  const fullText = readContentEditableText(field);
  const savedRange = extractSelectionInsideRoot(field);
  const selectedText = savedRange ? savedRange.toString() : '';
  const hasSelection = savedRange !== null && selectedText.length > 0;

  return {
    kind: 'contenteditable',
    fullText,
    targetText: hasSelection ? selectedText : fullText,
    hasSelection,
    savedRange: hasSelection ? savedRange : null,
  };
}

export function hasFieldChangedSinceSnapshot(
  field: EditableFieldElement,
  snapshot: FieldSnapshot
): boolean {
  if (snapshot.kind === 'form') {
    if (!isFormTextControl(field)) {
      return true;
    }
    return field.value !== snapshot.fullText;
  }

  if (
    normalizeComparableText(readContentEditableText(field)) !==
    normalizeComparableText(snapshot.fullText)
  ) {
    return true;
  }
  if (snapshot.hasSelection && snapshot.savedRange) {
    return (
      !field.contains(snapshot.savedRange.startContainer) ||
      !field.contains(snapshot.savedRange.endContainer)
    );
  }
  return false;
}
