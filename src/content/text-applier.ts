import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { computeTextDiffHunks, type TextDiffHunk } from '@/core/text/text-diff-hunks';
import { normalizeComparableText } from '@/core/text/text-normalization';
import { logSafe } from '@/shared/logger';
import type { EditableFieldElement } from '@/content/field-detector';
import {
  collectEditableSegments,
  getSelectionForNode,
  isFormTextControl,
  locateEditableTextPosition,
  readContentEditableText,
  type ContentEditableSnapshot,
  type EditableSegment,
  type EditableTextPosition,
  type FieldSnapshot,
  type FormFieldSnapshot,
} from '@/content/field-snapshot';

// Apenas marcações reais de formatação inline (nunca wrappers estruturais como <p>/<span>/<div>)
const RICH_INLINE_SELECTOR = 'b, strong, i, em, u, s, a, mark';

const MANAGED_EDITOR_SELF_SELECTOR = [
  '[data-lexical-editor="true"]',
  '[data-slate-editor="true"]',
  '.ProseMirror',
  '.ql-editor',
  '.public-DraftEditor-content',
  '[data-content-editable-leaf="true"]',
  '.ck-editor__editable',
  '.fr-element',
  'trix-editor',
  '.block-editor-rich-text__editable',
  'd-textarea [contenteditable="true"]',
].join(', ');

const MANAGED_EDITOR_DESCENDANT_SELECTOR = [
  '[data-lexical-text="true"]',
  '[data-contents="true"]',
  '[data-slate-node]',
  '[data-slate-string="true"]',
  '[data-content-editable-leaf="true"]',
  '[_d-id]',
].join(', ');

const SELECTION_SYNC_TIMEOUT_MS = 35;
const EDITOR_RECONCILE_DELAY_MS = 16;

export interface ApplySuccess {
  readonly usedNativeUndo: boolean;
}

export function isManagedRichEditor(el: HTMLElement): boolean {
  return (
    el.matches(MANAGED_EDITOR_SELF_SELECTOR) ||
    el.querySelector(MANAGED_EDITOR_DESCENDANT_SELECTOR) !== null
  );
}

export { normalizeComparableText };

function tryExecCommand(doc: Document, command: string, value?: string): boolean {
  const execFn: unknown = Reflect.get(doc, 'execCommand');
  if (typeof execFn !== 'function') {
    return false;
  }
  try {
    const args: unknown[] = value !== undefined ? [command, false, value] : [command, false];
    const result: unknown = Reflect.apply(execFn, doc, args);
    return result === true;
  } catch {
    return false;
  }
}

export function tryExecInsertText(doc: Document, text: string): boolean {
  return tryExecCommand(doc, 'insertText', text);
}

function tryExecReplaceSelection(doc: Document, text: string): boolean {
  if (text.length === 0) {
    return tryExecCommand(doc, 'delete');
  }
  return tryExecInsertText(doc, text);
}

export function tryExecUndo(doc: Document): boolean {
  return tryExecCommand(doc, 'undo');
}

function waitNextFrameOrTimeout(win: Window | null, delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (win && typeof win.requestAnimationFrame === 'function') {
      let settled = false;
      const done = (): void => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };
      const timer = setTimeout(done, delayMs);
      win.requestAnimationFrame(done);
      return;
    }
    setTimeout(resolve, delayMs);
  });
}

export function waitForSelectionSync(doc: Document): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      doc.removeEventListener('selectionchange', onSelectionChange);
      queueMicrotask(resolve);
    };
    const onSelectionChange = (): void => {
      finish();
    };
    const timer = setTimeout(finish, SELECTION_SYNC_TIMEOUT_MS);
    doc.addEventListener('selectionchange', onSelectionChange, { once: true });
  });
}

function setNativeFieldValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el.tagName.toLowerCase() === 'textarea'
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  const setter: unknown = descriptor ? Reflect.get(descriptor, 'set') : undefined;
  if (typeof setter === 'function') {
    Reflect.apply(setter, el, [value]);
    return;
  }
  el.value = value;
}

export function dispatchInputAndChangeEvents(
  el: HTMLElement,
  insertedText: string,
  includeChange = true
): void {
  const win = el.ownerDocument.defaultView;
  const InputEventCtor = win?.InputEvent ?? InputEvent;
  const inputEvent = new InputEventCtor('input', {
    bubbles: true,
    cancelable: false,
    inputType: 'insertReplacementText',
    data: insertedText,
  });
  el.dispatchEvent(inputEvent);

  if (includeChange) {
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

export function restoreFormCaret(
  el: HTMLInputElement | HTMLTextAreaElement,
  caretPos: number
): void {
  const clamped = Math.max(0, Math.min(caretPos, el.value.length));
  try {
    el.setSelectionRange(clamped, clamped);
  } catch {
    logSafe('warn', { event: 'caret_restore_skipped' });
  }
}

export function applyToFormField(
  el: HTMLInputElement | HTMLTextAreaElement,
  snapshot: FormFieldSnapshot,
  correctedText: string
): Result<ApplySuccess, RevisionError> {
  const start = snapshot.hasSelection ? snapshot.selectionStart : 0;
  const end = snapshot.hasSelection ? snapshot.selectionEnd : snapshot.fullText.length;
  const expectedFull = `${snapshot.fullText.slice(0, start)}${correctedText}${snapshot.fullText.slice(end)}`;
  const targetCaret = snapshot.hasSelection
    ? start + correctedText.length
    : Math.min(snapshot.selectionEnd, expectedFull.length);

  el.focus({ preventScroll: true });
  el.setSelectionRange(start, end);

  const usedExecCommand = tryExecInsertText(el.ownerDocument, correctedText);
  if (usedExecCommand && el.value === expectedFull) {
    restoreFormCaret(el, targetCaret);
    return ok({ usedNativeUndo: true });
  }

  setNativeFieldValue(el, expectedFull);
  dispatchInputAndChangeEvents(el, correctedText, true);
  restoreFormCaret(el, targetCaret);

  if (el.value !== expectedFull) {
    return err(createRevisionError('APPLY_FAILED', false));
  }
  return ok({ usedNativeUndo: false });
}

function selectRangeInWindow(root: HTMLElement, range: Range): Selection | null {
  const selection = getSelectionForNode(root);
  if (!selection) {
    return null;
  }
  root.focus({ preventScroll: true });
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

function selectAllContentInEditable(root: HTMLElement): void {
  root.focus({ preventScroll: true });
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  selectRangeInWindow(root, range);
}

function tryDispatchPasteText(el: HTMLElement, text: string): boolean {
  const win = el.ownerDocument.defaultView;
  const DataTransferCtor = win?.DataTransfer ?? globalThis.DataTransfer;
  const ClipboardEventCtor = win?.ClipboardEvent ?? globalThis.ClipboardEvent;
  if (typeof DataTransferCtor !== 'function' || typeof ClipboardEventCtor !== 'function') {
    return false;
  }

  try {
    const dataTransfer = new DataTransferCtor();
    dataTransfer.setData('text/plain', text);
    const pasteEvent = new ClipboardEventCtor('paste', {
      clipboardData: dataTransfer,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    el.dispatchEvent(pasteEvent);
    return pasteEvent.defaultPrevented;
  } catch {
    return false;
  }
}

function matchesExpectedEditableText(el: HTMLElement, expectedText: string): boolean {
  const actual = normalizeComparableText(readContentEditableText(el));
  const expected = normalizeComparableText(expectedText);
  if (actual === expected) {
    return true;
  }
  const trimmedExpected = expected.trim();
  return trimmedExpected.length > 0 && actual.trim() === trimmedExpected;
}

async function tryManagedInsertStep(
  el: HTMLElement,
  text: string,
  method: 'insertText' | 'paste',
  selectRange?: Range
): Promise<boolean> {
  if (selectRange) {
    selectRangeInWindow(el, selectRange.cloneRange());
  } else {
    selectAllContentInEditable(el);
  }
  await waitForSelectionSync(el.ownerDocument);

  const triggered =
    method === 'paste' ? tryDispatchPasteText(el, text) : tryExecInsertText(el.ownerDocument, text);
  // Em editores gerenciados (Lexical/Slate), beforeinput.preventDefault() faz execCommand retornar false mesmo após atualizar o DOM
  if (method === 'paste' && !triggered) {
    return false;
  }

  await waitNextFrameOrTimeout(el.ownerDocument.defaultView, EDITOR_RECONCILE_DELAY_MS);
  return true;
}

export async function replaceInManagedEditor(
  el: HTMLElement,
  correctedText: string,
  previousFullText: string,
  targetRange?: Range
): Promise<Result<ApplySuccess, RevisionError>> {
  const preferPasteFirst = correctedText.includes('\n');
  const methods: readonly ('insertText' | 'paste')[] = preferPasteFirst
    ? ['paste', 'insertText']
    : ['insertText', 'paste'];

  for (const method of methods) {
    const triggered = await tryManagedInsertStep(el, correctedText, method, targetRange);
    if (!triggered) {
      continue;
    }
    if (targetRange) {
      const updated = normalizeComparableText(readContentEditableText(el));
      if (updated !== normalizeComparableText(previousFullText)) {
        return ok({ usedNativeUndo: true });
      }
      continue;
    }
    if (matchesExpectedEditableText(el, correctedText)) {
      return ok({ usedNativeUndo: true });
    }
  }

  return err(createRevisionError('APPLY_FAILED', false));
}

function replaceRangeSafely(root: HTMLElement, range: Range, text: string): boolean {
  const beforeRootText = readContentEditableText(root);
  const selectedText = range.toString();
  selectRangeInWindow(root, range);
  if (
    tryExecReplaceSelection(root.ownerDocument, text) &&
    (selectedText === text || readContentEditableText(root) !== beforeRootText)
  ) {
    return true;
  }

  range.deleteContents();
  if (text.length > 0) {
    const textNode = root.ownerDocument.createTextNode(text);
    range.insertNode(textNode);

    const selection = getSelectionForNode(root);
    if (selection) {
      const collapsed = root.ownerDocument.createRange();
      collapsed.setStart(textNode, textNode.data.length);
      collapsed.collapse(true);
      selection.removeAllRanges();
      selection.addRange(collapsed);
    }
  }
  dispatchInputAndChangeEvents(root, text, false);
  return false;
}

function isResolvedPositionValid(pos: EditableTextPosition | null): pos is EditableTextPosition {
  return pos !== null && pos.node.isConnected && pos.localOffset <= pos.node.data.length;
}

function rangeContainsExcludedNode(range: Range): boolean {
  const fragment = range.cloneContents();
  return fragment.querySelector('code, pre, [contenteditable="false"]') !== null;
}

function replaceTextNodeSlice(
  root: HTMLElement,
  node: Text,
  startOffset: number,
  endOffset: number,
  replacement: string
): boolean {
  const beforeNodeData = node.data;
  const beforeNextSibling = node.nextSibling;
  const beforePrevSibling = node.previousSibling;
  const currentSlice = beforeNodeData.slice(startOffset, endOffset);
  const range = root.ownerDocument.createRange();
  range.setStart(node, startOffset);
  range.setEnd(node, endOffset);
  selectRangeInWindow(root, range);

  if (tryExecReplaceSelection(root.ownerDocument, replacement)) {
    const didMutate =
      currentSlice === replacement ||
      !node.isConnected ||
      node.data !== beforeNodeData ||
      node.nextSibling !== beforeNextSibling ||
      node.previousSibling !== beforePrevSibling;
    if (didMutate) {
      return true;
    }
  }

  node.replaceData(startOffset, endOffset - startOffset, replacement);
  dispatchInputAndChangeEvents(root, replacement, false);
  return false;
}

function resolveHunkNodePositions(
  root: HTMLElement,
  segments: EditableSegment[],
  hunk: TextDiffHunk
): {
  readonly segments: EditableSegment[];
  readonly startPos: EditableTextPosition | null;
  readonly endPos: EditableTextPosition | null;
} {
  const startPos = locateEditableTextPosition(segments, hunk.start);
  const endPos = locateEditableTextPosition(segments, hunk.end);
  if (isResolvedPositionValid(startPos) && isResolvedPositionValid(endPos)) {
    return { segments, startPos, endPos };
  }
  const refreshed = collectEditableSegments(root);
  return {
    segments: refreshed,
    startPos: locateEditableTextPosition(refreshed, hunk.start),
    endPos: locateEditableTextPosition(refreshed, hunk.end),
  };
}

function applyCrossNodeRichHunk(
  root: HTMLElement,
  startPos: EditableTextPosition,
  endPos: EditableTextPosition,
  replacement: string
): { readonly usedNativeUndo: boolean; readonly invalidatedSegments: boolean } {
  const range = root.ownerDocument.createRange();
  range.setStart(startPos.node, startPos.localOffset);
  range.setEnd(endPos.node, endPos.localOffset);

  // Nunca permitir que um Range apague nós excluídos (<code>, <pre>, contenteditable="false")
  if (rangeContainsExcludedNode(range)) {
    const usedNativeUndo = replaceTextNodeSlice(
      root,
      startPos.node,
      startPos.localOffset,
      startPos.node.data.length,
      replacement
    );
    return { usedNativeUndo, invalidatedSegments: !startPos.node.isConnected };
  }

  return {
    usedNativeUndo: replaceRangeSafely(root, range, replacement),
    invalidatedSegments: true,
  };
}

function applyHunkToRichEditable(
  root: HTMLElement,
  hunk: TextDiffHunk,
  segments: EditableSegment[]
): {
  readonly applied: boolean;
  readonly usedNativeUndo: boolean;
  readonly segments: EditableSegment[];
  readonly invalidatedSegments: boolean;
} {
  const resolved = resolveHunkNodePositions(root, segments, hunk);
  const { startPos, endPos } = resolved;
  if (!startPos || !endPos) {
    return {
      applied: false,
      usedNativeUndo: false,
      segments: resolved.segments,
      invalidatedSegments: false,
    };
  }

  if (startPos.node === endPos.node) {
    const usedNativeUndo = replaceTextNodeSlice(
      root,
      startPos.node,
      startPos.localOffset,
      endPos.localOffset,
      hunk.replacement
    );
    return {
      applied: true,
      usedNativeUndo,
      segments: resolved.segments,
      invalidatedSegments: !startPos.node.isConnected,
    };
  }

  const cross = applyCrossNodeRichHunk(root, startPos, endPos, hunk.replacement);
  return {
    applied: true,
    usedNativeUndo: cross.usedNativeUndo,
    segments: resolved.segments,
    invalidatedSegments: cross.invalidatedSegments,
  };
}

function applyRichHunks(
  root: HTMLElement,
  originalText: string,
  correctedText: string
): { readonly applied: boolean; readonly usedNativeUndo: boolean } {
  const hunks = computeTextDiffHunks(originalText, correctedText);
  if (hunks.length === 0) {
    return { applied: true, usedNativeUndo: true };
  }

  let segments = collectEditableSegments(root);
  let allUsedNativeUndo = true;
  for (let i = hunks.length - 1; i >= 0; i -= 1) {
    const hunk = hunks[i];
    if (!hunk) {
      continue;
    }
    const res = applyHunkToRichEditable(root, hunk, segments);
    if (!res.applied) {
      return { applied: false, usedNativeUndo: false };
    }
    segments = res.invalidatedSegments ? collectEditableSegments(root) : res.segments;
    allUsedNativeUndo = allUsedNativeUndo && res.usedNativeUndo;
  }
  return { applied: true, usedNativeUndo: allUsedNativeUndo };
}

function replaceWholeContentEditable(root: HTMLElement, correctedText: string): boolean {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  return replaceRangeSafely(root, range, correctedText);
}

function applyUnmanagedEditableStrategy(
  el: HTMLElement,
  originalText: string,
  correctedText: string
): boolean {
  const hasRichInline = el.querySelector(RICH_INLINE_SELECTOR) !== null;
  const hasMultipleBlocks = collectEditableSegments(el).some((seg) => seg.kind === 'break');
  if (hasRichInline || hasMultipleBlocks) {
    const richRes = applyRichHunks(el, originalText, correctedText);
    if (richRes.applied) {
      return richRes.usedNativeUndo;
    }
  }
  return replaceWholeContentEditable(el, correctedText);
}

export async function applyToContentEditable(
  el: HTMLElement,
  snapshot: ContentEditableSnapshot,
  correctedText: string
): Promise<Result<ApplySuccess, RevisionError>> {
  if (isManagedRichEditor(el)) {
    return replaceInManagedEditor(
      el,
      correctedText,
      snapshot.fullText,
      snapshot.hasSelection && snapshot.savedRange ? snapshot.savedRange : undefined
    );
  }

  if (snapshot.hasSelection && snapshot.savedRange) {
    const usedNativeUndo = replaceRangeSafely(el, snapshot.savedRange.cloneRange(), correctedText);
    const updatedText = readContentEditableText(el);
    if (correctedText !== snapshot.targetText && updatedText === snapshot.fullText) {
      return err(createRevisionError('APPLY_FAILED', false));
    }
    return ok({ usedNativeUndo });
  }

  const usedNativeUndo = applyUnmanagedEditableStrategy(el, snapshot.fullText, correctedText);
  const updatedText = readContentEditableText(el);
  if (correctedText !== snapshot.fullText && updatedText === snapshot.fullText) {
    return err(createRevisionError('APPLY_FAILED', false));
  }

  return ok({ usedNativeUndo });
}

export async function applyFieldReplacement(
  field: EditableFieldElement,
  snapshot: FieldSnapshot,
  correctedText: string
): Promise<Result<ApplySuccess, RevisionError>> {
  if (snapshot.kind === 'form') {
    if (!isFormTextControl(field)) {
      return err(createRevisionError('APPLY_FAILED', false));
    }
    return applyToFormField(field, snapshot, correctedText);
  }

  return applyToContentEditable(field, snapshot, correctedText);
}
