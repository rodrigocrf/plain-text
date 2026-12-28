import { computeTextDiffHunks, type TextDiffHunk } from '@/core/text/text-diff-hunks';
import {
  normalizeComparableText,
  prepareTextForAnalysis,
  type PreparedAnalysisText,
} from '@/core/text/text-normalization';
import type { SpellcheckWordSpan } from '@/shared/messages';
import { populateCanvasFromPlainText } from '@/editor/dom-serializer';

const EDITOR_BLOCK_TAGS = new Set(['blockquote', 'div', 'h1', 'h2', 'h3', 'li', 'ol', 'p', 'ul']);
const LEAF_BLOCK_TAGS = new Set(['blockquote', 'div', 'h1', 'h2', 'h3', 'li', 'p']);

export type EditorSegment =
  | { readonly kind: 'text'; readonly node: Text; readonly start: number; readonly end: number }
  | { readonly kind: 'break'; readonly start: number; readonly end: number };

export interface EditorTextPosition {
  readonly node: Text;
  readonly localOffset: number;
}

interface CollectorState {
  readonly segments: EditorSegment[];
  offset: number;
  lastBlock: HTMLElement | null;
}

function findClosestBlock(node: Node, root: HTMLElement): HTMLElement {
  let current = node.parentElement;
  while (current && current !== root) {
    if (EDITOR_BLOCK_TAGS.has(current.tagName.toLowerCase())) {
      return current;
    }
    current = current.parentElement;
  }
  return root;
}

function hasContentInSubtree(node: Node): boolean {
  if (node instanceof Text) {
    return node.data.length > 0;
  }
  if (node instanceof HTMLElement && node.tagName.toLowerCase() === 'br') {
    return true;
  }
  for (const child of Array.from(node.childNodes)) {
    if (hasContentInSubtree(child)) {
      return true;
    }
  }
  return false;
}

function hasSiblingContent(brNode: HTMLElement, block: HTMLElement, dir: 'prev' | 'next'): boolean {
  let current: Node | null = brNode;
  while (current && current !== block) {
    let sib = dir === 'prev' ? current.previousSibling : current.nextSibling;
    while (sib) {
      if (hasContentInSubtree(sib)) {
        return true;
      }
      sib = dir === 'prev' ? sib.previousSibling : sib.nextSibling;
    }
    current = current.parentNode;
  }
  return false;
}

function pushBreak(state: CollectorState): void {
  state.segments.push({ kind: 'break', start: state.offset, end: state.offset + 1 });
  state.offset += 1;
}

function emitTransition(block: HTMLElement, state: CollectorState): void {
  if (state.lastBlock !== null && state.lastBlock !== block && state.segments.length > 0) {
    pushBreak(state);
  }
}

function visitBr(brNode: HTMLElement, root: HTMLElement, state: CollectorState): void {
  const block = findClosestBlock(brNode, root);
  const hasPrev = hasSiblingContent(brNode, block, 'prev');
  const hasNext = hasSiblingContent(brNode, block, 'next');

  if (block !== root && !hasPrev && !hasNext) {
    if (state.lastBlock !== null && state.lastBlock !== block && state.segments.length > 0) {
      pushBreak(state);
      state.lastBlock = block;
    }
    return;
  }
  emitTransition(block, state);
  if (block !== root && !hasNext) {
    state.lastBlock = block;
    return;
  }
  pushBreak(state);
  state.lastBlock = block;
}

function visitNode(node: Node, root: HTMLElement, state: CollectorState): void {
  if (node instanceof Text) {
    if (node.data.length === 0) {
      return;
    }
    const block = findClosestBlock(node, root);
    emitTransition(block, state);
    state.segments.push({
      kind: 'text',
      node,
      start: state.offset,
      end: state.offset + node.data.length,
    });
    state.offset += node.data.length;
    state.lastBlock = block;
    return;
  }
  if (node instanceof HTMLElement && node.tagName.toLowerCase() === 'br') {
    visitBr(node, root, state);
    return;
  }
  for (const child of Array.from(node.childNodes)) {
    visitNode(child, root, state);
  }
}

export function collectEditorTextSegments(root: HTMLElement): EditorSegment[] {
  const state: CollectorState = { segments: [], offset: 0, lastBlock: null };
  visitNode(root, root, state);
  return state.segments;
}

export function readEditorPlainText(root: HTMLElement): string {
  const segments = collectEditorTextSegments(root);
  if (segments.length === 0) {
    return root.textContent;
  }
  return segments.map((seg) => (seg.kind === 'break' ? '\n' : seg.node.data)).join('');
}

function tryAdjacentTextSegment(
  neighbor: EditorSegment | undefined,
  globalOffset: number,
  atStart: boolean
): EditorTextPosition | null {
  if (neighbor?.kind !== 'text') {
    return null;
  }
  if (atStart && neighbor.start === globalOffset) {
    return { node: neighbor.node, localOffset: 0 };
  }
  if (!atStart && neighbor.end === globalOffset) {
    return { node: neighbor.node, localOffset: neighbor.end - neighbor.start };
  }
  return null;
}

function resolveTextNodeBoundary(
  segments: readonly EditorSegment[],
  index: number,
  seg: Extract<EditorSegment, { readonly kind: 'text' }>,
  globalOffset: number,
  bias: 'start' | 'end'
): EditorTextPosition {
  if (bias === 'start' && globalOffset === seg.end) {
    const nextPos = tryAdjacentTextSegment(segments[index + 1], globalOffset, true);
    if (nextPos) {
      return nextPos;
    }
  }
  if (bias === 'end' && globalOffset === seg.start) {
    const prevPos = tryAdjacentTextSegment(segments[index - 1], globalOffset, false);
    if (prevPos) {
      return prevPos;
    }
  }
  return { node: seg.node, localOffset: globalOffset - seg.start };
}

function resolveBoundaryTextSegment(
  segments: readonly EditorSegment[],
  index: number,
  globalOffset: number,
  bias: 'start' | 'end'
): EditorTextPosition | null {
  const seg = segments[index];
  if (!seg) {
    return null;
  }
  if (seg.kind === 'text') {
    return resolveTextNodeBoundary(segments, index, seg, globalOffset, bias);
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

export function locateEditorOffset(
  segments: readonly EditorSegment[],
  globalOffset: number,
  bias: 'start' | 'end' = 'start'
): EditorTextPosition | null {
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
      return resolveBoundaryTextSegment(segments, mid, globalOffset, bias);
    }
  }
  return null;
}

export function createEditorRangeForSpan(
  root: HTMLElement,
  segments: readonly EditorSegment[],
  start: number,
  end: number
): Range | null {
  const startPos = locateEditorOffset(segments, start, 'start');
  const endPos = locateEditorOffset(segments, end, 'end');
  if (!startPos || !endPos) {
    return null;
  }
  const range = root.ownerDocument.createRange();
  range.setStart(startPos.node, startPos.localOffset);
  range.setEnd(endPos.node, endPos.localOffset);
  return range;
}

function mapAnalysisOffsetToRaw(
  prepared: PreparedAnalysisText,
  analysisOffset: number,
  isEnd: boolean
): number {
  const map = prepared.rawIndexByAnalysisChar;
  if (!map) {
    return analysisOffset;
  }
  if (analysisOffset <= 0) {
    return 0;
  }
  if (analysisOffset >= map.length) {
    return prepared.rawText.length;
  }
  if (isEnd) {
    const prevRaw = map[analysisOffset - 1];
    return prevRaw !== undefined ? prevRaw + 1 : prepared.rawText.length;
  }
  return map[analysisOffset] ?? prepared.rawText.length;
}

function mapHunksToRawOffsets(
  prepared: PreparedAnalysisText,
  hunks: readonly TextDiffHunk[]
): TextDiffHunk[] {
  if (!prepared.rawIndexByAnalysisChar) {
    return [...hunks];
  }
  return hunks.map((hunk) => ({
    start: mapAnalysisOffsetToRaw(prepared, hunk.start, false),
    end: mapAnalysisOffsetToRaw(prepared, hunk.end, true),
    replacement: hunk.replacement,
  }));
}

function applyHunkInEditorDom(
  root: HTMLElement,
  segments: EditorSegment[],
  start: number,
  end: number,
  replacement: string
): { readonly applied: boolean; readonly segments: EditorSegment[] } {
  const isInsertion = start === end;
  const startPos = locateEditorOffset(segments, start, isInsertion ? 'end' : 'start');
  const endPos = locateEditorOffset(segments, end, 'end');
  if (!startPos || !endPos) {
    return { applied: false, segments };
  }

  if (startPos.node === endPos.node) {
    startPos.node.replaceData(
      startPos.localOffset,
      endPos.localOffset - startPos.localOffset,
      replacement
    );
    return { applied: true, segments: collectEditorTextSegments(root) };
  }

  const range = root.ownerDocument.createRange();
  range.setStart(startPos.node, startPos.localOffset);
  range.setEnd(endPos.node, endPos.localOffset);
  range.deleteContents();
  if (replacement.length > 0) {
    range.insertNode(root.ownerDocument.createTextNode(replacement));
  }
  return { applied: true, segments: collectEditorTextSegments(root) };
}

function applyHunksWithinElement(container: HTMLElement, expectedText: string): boolean {
  const rawText = readEditorPlainText(container);
  const prepared = prepareTextForAnalysis(rawText);
  const expectedNormalized = normalizeComparableText(expectedText);
  if (prepared.analysisText === expectedNormalized) {
    return true;
  }

  const rawHunks = mapHunksToRawOffsets(
    prepared,
    computeTextDiffHunks(prepared.analysisText, expectedNormalized)
  );
  let segments = collectEditorTextSegments(container);
  for (let i = rawHunks.length - 1; i >= 0; i -= 1) {
    const hunk = rawHunks[i];
    if (!hunk) {
      continue;
    }
    const step = applyHunkInEditorDom(container, segments, hunk.start, hunk.end, hunk.replacement);
    if (!step.applied) {
      return false;
    }
    segments = step.segments;
  }
  return normalizeComparableText(readEditorPlainText(container)) === expectedNormalized;
}

function hasNestedBlockChild(el: HTMLElement): boolean {
  for (const child of Array.from(el.children)) {
    if (child instanceof HTMLElement && EDITOR_BLOCK_TAGS.has(child.tagName.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function collectNonEmptyLeafBlocks(root: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  const walk = (container: HTMLElement): void => {
    for (const child of Array.from(container.children)) {
      if (!(child instanceof HTMLElement)) {
        continue;
      }
      const tag = child.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol' || hasNestedBlockChild(child)) {
        walk(child);
        continue;
      }
      if (LEAF_BLOCK_TAGS.has(tag) && readEditorPlainText(child).trim().length > 0) {
        result.push(child);
      }
    }
  };
  walk(root);
  return result;
}

function replaceBlockPreservingPrimaryWrapper(block: HTMLElement, nextText: string): void {
  const onlyChild = block.childNodes.length === 1 ? block.firstChild : null;
  if (onlyChild instanceof HTMLElement && onlyChild.tagName.toLowerCase() !== 'br') {
    onlyChild.textContent = nextText;
    return;
  }
  block.textContent = nextText;
}

function tryApplyBlockAlignedRevision(canvas: HTMLElement, correctedText: string): boolean {
  const blocks = collectNonEmptyLeafBlocks(canvas);
  const correctedParagraphs = normalizeComparableText(correctedText)
    .split(/\n+/)
    .filter((line) => line.trim().length > 0);

  if (blocks.length === 0 || blocks.length !== correctedParagraphs.length) {
    return false;
  }

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const targetParagraph = correctedParagraphs[i];
    if (!block || targetParagraph === undefined) {
      continue;
    }
    const appliedCleanly = applyHunksWithinElement(block, targetParagraph);
    if (!appliedCleanly) {
      replaceBlockPreservingPrimaryWrapper(block, targetParagraph);
    }
  }
  return true;
}

/**
 * Aplica correções ao canvas rico sem jamais descartar hunks silenciosamente:
 * 1) Preferencialmente alinha bloco a bloco (preservando <strong>, <em>, fontes e <p><br></p>);
 * 2) Caso a IA tenha fundido/dividido parágrafos, aplica diff global com verificação;
 * 3) Como último recurso, substitui os parágrafos garantindo integridade total da correção.
 */
export function applyTextDiffToEditorCanvas(
  canvas: HTMLElement,
  originalText: string,
  correctedText: string
): boolean {
  if (normalizeComparableText(originalText) === normalizeComparableText(correctedText)) {
    return false;
  }
  if (tryApplyBlockAlignedRevision(canvas, correctedText)) {
    return true;
  }
  if (applyHunksWithinElement(canvas, correctedText)) {
    return true;
  }
  populateCanvasFromPlainText(canvas, correctedText, canvas.ownerDocument);
  return true;
}

export function applySingleIssueFix(canvas: HTMLElement, span: SpellcheckWordSpan): boolean {
  if (span.suggestion === undefined) {
    return false;
  }
  const segments = collectEditorTextSegments(canvas);
  const step = applyHunkInEditorDom(canvas, segments, span.start, span.end, span.suggestion);
  return step.applied;
}

export function applyReplacementToSelectionRange(
  canvas: HTMLElement,
  savedRange: Range,
  correctedText: string
): boolean {
  if (!canvas.contains(savedRange.startContainer) || !canvas.contains(savedRange.endContainer)) {
    return false;
  }
  const range = savedRange.cloneRange();
  range.deleteContents();
  if (correctedText.length > 0) {
    const textNode = canvas.ownerDocument.createTextNode(correctedText);
    range.insertNode(textNode);
    const sel = canvas.ownerDocument.defaultView?.getSelection();
    if (sel) {
      const caret = canvas.ownerDocument.createRange();
      caret.setStart(textNode, textNode.data.length);
      caret.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caret);
    }
  }
  return true;
}
