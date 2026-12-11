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

function appendTextNodeSegment(node: Text, root: HTMLElement, state: SegmentCollectorState): void {
  const block = findClosestBlockAncestor(node, root);
  if (state.lastBlock !== null && state.lastBlock !== block && state.segments.length > 0) {
    const prev = state.segments[state.segments.length - 1];
    if (prev?.kind !== 'break') {
      pushBreakSegment(state);
    }
  }
  const len = node.data.length;
  state.segments.push({ kind: 'text', node, start: state.offset, end: state.offset + len });
  state.offset += len;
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
    pushBreakSegment(state);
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

function extractSelectionInsideRoot(root: HTMLElement): Range | null {
  const selection = root.ownerDocument.defaultView?.getSelection();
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

  if (readContentEditableText(field) !== snapshot.fullText) {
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
