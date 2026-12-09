import type { EditableFieldElement } from '@/content/field-detector';
import {
  collectEditableSegments,
  isFormTextControl,
  readContentEditableText,
  type FieldSnapshot,
} from '@/content/field-snapshot';
import {
  applyToFormField,
  dispatchInputAndChangeEvents,
  isManagedRichEditor,
  normalizeComparableText,
  replaceInManagedEditor,
  tryExecInsertText,
  tryExecUndo,
  waitForSelectionSync,
} from '@/content/text-applier';

interface TextNodeBackup {
  readonly node: Text;
  readonly previousData: string;
}

interface FormUndoEntry {
  readonly kind: 'form';
  readonly previousFullText: string;
  readonly previousSelectionStart: number;
  readonly previousSelectionEnd: number;
}

interface ContentEditableUndoEntry {
  readonly kind: 'contenteditable';
  readonly previousFullText: string;
  readonly nodeBackups: readonly TextNodeBackup[];
}

type UndoEntry = FormUndoEntry | ContentEditableUndoEntry;

function restoreTextNodeBackups(root: HTMLElement, backups: readonly TextNodeBackup[]): boolean {
  if (backups.length === 0) {
    return false;
  }
  const allConnected = backups.every((item) => root.contains(item.node));
  if (!allConnected) {
    return false;
  }

  const selection = root.ownerDocument.defaultView?.getSelection();
  let usedNativeExec = false;

  for (const item of backups) {
    if (item.node.data === item.previousData) {
      continue;
    }
    const range = root.ownerDocument.createRange();
    range.selectNodeContents(item.node);
    if (selection) {
      root.focus({ preventScroll: true });
      selection.removeAllRanges();
      selection.addRange(range);
      if (tryExecInsertText(root.ownerDocument, item.previousData)) {
        usedNativeExec = true;
        continue;
      }
    }
    item.node.data = item.previousData;
  }

  if (!usedNativeExec) {
    dispatchInputAndChangeEvents(root, '', false);
  }
  return true;
}

function restoreWholeEditableText(root: HTMLElement, previousText: string): boolean {
  const selection = root.ownerDocument.defaultView?.getSelection();
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  if (selection) {
    root.focus({ preventScroll: true });
    selection.removeAllRanges();
    selection.addRange(range);
    if (tryExecInsertText(root.ownerDocument, previousText)) {
      return true;
    }
  }
  range.deleteContents();
  range.insertNode(root.ownerDocument.createTextNode(previousText));
  dispatchInputAndChangeEvents(root, previousText, false);
  return true;
}

async function undoInManagedEditor(root: HTMLElement, previousFullText: string): Promise<boolean> {
  root.focus({ preventScroll: true });
  if (tryExecUndo(root.ownerDocument)) {
    await waitForSelectionSync(root.ownerDocument);
    if (
      normalizeComparableText(readContentEditableText(root)) ===
      normalizeComparableText(previousFullText)
    ) {
      return true;
    }
  }

  const currentText = readContentEditableText(root);
  const replaced = await replaceInManagedEditor(root, previousFullText, currentText);
  return replaced.ok;
}

/**
 * Histórico volátil de desfazer mantido exclusivamente em RAM via WeakMap.
 * Nunca persiste texto do usuário em chrome.storage (text-field-integration).
 */
export class UndoManager {
  private readonly history = new WeakMap<HTMLElement, UndoEntry>();

  public captureBeforeApply(field: EditableFieldElement, snapshot: FieldSnapshot): void {
    if (snapshot.kind === 'form') {
      this.history.set(field, {
        kind: 'form',
        previousFullText: snapshot.fullText,
        previousSelectionStart: snapshot.selectionStart,
        previousSelectionEnd: snapshot.selectionEnd,
      });
      return;
    }

    const segments = collectEditableSegments(field);
    const nodeBackups: TextNodeBackup[] = [];
    for (const seg of segments) {
      if (seg.kind === 'text') {
        nodeBackups.push({ node: seg.node, previousData: seg.node.data });
      }
    }

    this.history.set(field, {
      kind: 'contenteditable',
      previousFullText: snapshot.fullText,
      nodeBackups,
    });
  }

  public canUndo(field: EditableFieldElement): boolean {
    return this.history.has(field);
  }

  public clear(field: EditableFieldElement): void {
    this.history.delete(field);
  }

  public async undo(field: EditableFieldElement): Promise<boolean> {
    const entry = this.history.get(field);
    if (!entry) {
      return false;
    }
    this.history.delete(field);

    if (entry.kind === 'form') {
      if (!isFormTextControl(field)) {
        return false;
      }
      const res = applyToFormField(
        field,
        {
          kind: 'form',
          fullText: field.value,
          targetText: field.value,
          selectionStart: entry.previousSelectionStart,
          selectionEnd: entry.previousSelectionEnd,
          hasSelection: false,
        },
        entry.previousFullText
      );
      return res.ok;
    }

    if (isManagedRichEditor(field)) {
      return undoInManagedEditor(field, entry.previousFullText);
    }

    if (restoreTextNodeBackups(field, entry.nodeBackups)) {
      return true;
    }
    return restoreWholeEditableText(field, entry.previousFullText);
  }
}
