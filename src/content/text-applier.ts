import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { computeTextDiffHunks, type TextDiffHunk } from '@/core/text/text-diff-hunks';
import { logSafe } from '@/shared/logger';
import type { EditableFieldElement } from '@/content/field-detector';
import {
  collectEditableSegments,
  isFormTextControl,
  readContentEditableText,
  type ContentEditableSnapshot,
  type EditableSegment,
  type FieldSnapshot,
  type FormFieldSnapshot,
} from '@/content/field-snapshot';

const RICH_INLINE_SELECTOR = 'b, strong, i, em, u, s, a, mark, span, p, div, li, blockquote';

export interface ApplySuccess {
  readonly usedNativeUndo: boolean;
}

export function tryExecInsertText(doc: Document, text: string): boolean {
  const execFn: unknown = Reflect.get(doc, 'execCommand');
  if (typeof execFn !== 'function') {
    return false;
  }
  try {
    const result: unknown = Reflect.apply(execFn, doc, ['insertText', false, text]);
    return result === true;
  } catch {
    return false;
  }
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
  const selection = root.ownerDocument.defaultView?.getSelection();
  if (!selection) {
    return null;
  }
  root.focus({ preventScroll: true });
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

function replaceRangeSafely(root: HTMLElement, range: Range, text: string): boolean {
  selectRangeInWindow(root, range);
  if (tryExecInsertText(root.ownerDocument, text)) {
    return true;
  }

  range.deleteContents();
  const textNode = root.ownerDocument.createTextNode(text);
  range.insertNode(textNode);

  const selection = root.ownerDocument.defaultView?.getSelection();
  if (selection) {
    const collapsed = root.ownerDocument.createRange();
    collapsed.setStart(textNode, textNode.data.length);
    collapsed.collapse(true);
    selection.removeAllRanges();
    selection.addRange(collapsed);
  }
  dispatchInputAndChangeEvents(root, text, false);
  return false;
}

function locateNodePosition(
  segments: readonly EditableSegment[],
  globalOffset: number
): { readonly node: Text; readonly localOffset: number } | null {
  for (const seg of segments) {
    if (seg.kind === 'text' && globalOffset >= seg.start && globalOffset <= seg.end) {
      return { node: seg.node, localOffset: globalOffset - seg.start };
    }
  }
  return null;
}

function applyHunkToRichEditable(
  root: HTMLElement,
  hunk: TextDiffHunk
): { readonly applied: boolean; readonly usedNativeUndo: boolean } {
  const segments = collectEditableSegments(root);
  const startPos = locateNodePosition(segments, hunk.start);
  const endPos = locateNodePosition(segments, hunk.end);
  if (!startPos || !endPos) {
    return { applied: false, usedNativeUndo: false };
  }

  const range = root.ownerDocument.createRange();
  range.setStart(startPos.node, startPos.localOffset);
  range.setEnd(endPos.node, endPos.localOffset);

  if (startPos.node === endPos.node) {
    selectRangeInWindow(root, range);
    if (tryExecInsertText(root.ownerDocument, hunk.replacement)) {
      return { applied: true, usedNativeUndo: true };
    }
    startPos.node.replaceData(
      startPos.localOffset,
      endPos.localOffset - startPos.localOffset,
      hunk.replacement
    );
    dispatchInputAndChangeEvents(root, hunk.replacement, false);
    return { applied: true, usedNativeUndo: false };
  }

  const usedNativeUndo = replaceRangeSafely(root, range, hunk.replacement);
  return { applied: true, usedNativeUndo };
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

  let allUsedNativeUndo = true;
  for (let i = hunks.length - 1; i >= 0; i -= 1) {
    const hunk = hunks[i];
    if (!hunk) {
      continue;
    }
    const res = applyHunkToRichEditable(root, hunk);
    if (!res.applied) {
      return { applied: false, usedNativeUndo: false };
    }
    allUsedNativeUndo = allUsedNativeUndo && res.usedNativeUndo;
  }
  return { applied: true, usedNativeUndo: allUsedNativeUndo };
}

function replaceWholeContentEditable(root: HTMLElement, correctedText: string): boolean {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  return replaceRangeSafely(root, range, correctedText);
}

function applyWholeEditableStrategy(
  el: HTMLElement,
  originalText: string,
  correctedText: string
): boolean {
  const hasRichStructure = el.querySelector(RICH_INLINE_SELECTOR) !== null;
  if (hasRichStructure) {
    const richRes = applyRichHunks(el, originalText, correctedText);
    if (richRes.applied) {
      return richRes.usedNativeUndo;
    }
  }
  return replaceWholeContentEditable(el, correctedText);
}

export function applyToContentEditable(
  el: HTMLElement,
  snapshot: ContentEditableSnapshot,
  correctedText: string
): Result<ApplySuccess, RevisionError> {
  if (snapshot.hasSelection && snapshot.savedRange) {
    const usedNativeUndo = replaceRangeSafely(el, snapshot.savedRange.cloneRange(), correctedText);
    const updatedText = readContentEditableText(el);
    if (correctedText !== snapshot.targetText && updatedText === snapshot.fullText) {
      return err(createRevisionError('APPLY_FAILED', false));
    }
    return ok({ usedNativeUndo });
  }

  const usedNativeUndo = applyWholeEditableStrategy(el, snapshot.fullText, correctedText);
  const updatedText = readContentEditableText(el);
  if (correctedText !== snapshot.fullText && updatedText === snapshot.fullText) {
    return err(createRevisionError('APPLY_FAILED', false));
  }

  return ok({ usedNativeUndo });
}

export function applyFieldReplacement(
  field: EditableFieldElement,
  snapshot: FieldSnapshot,
  correctedText: string
): Result<ApplySuccess, RevisionError> {
  if (snapshot.kind === 'form') {
    if (!isFormTextControl(field)) {
      return err(createRevisionError('APPLY_FAILED', false));
    }
    return applyToFormField(field, snapshot, correctedText);
  }

  return applyToContentEditable(field, snapshot, correctedText);
}
