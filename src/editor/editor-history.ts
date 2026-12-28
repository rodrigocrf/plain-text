const MAX_HISTORY_ENTRIES = 50;

export interface EditorHistorySnapshot {
  readonly nodes: readonly Node[];
  readonly label: string;
}

function cloneCanvasNodes(canvas: HTMLElement): readonly Node[] {
  return Array.from(canvas.childNodes).map((node) => node.cloneNode(true));
}

function restoreCanvasNodes(canvas: HTMLElement, nodes: readonly Node[]): void {
  canvas.replaceChildren(...nodes.map((node) => node.cloneNode(true)));
}

/**
 * Pilha de Desfazer/Refazer mantida exclusivamente em memória volátil (RAM da guia)
 * para operações de revisão em massa, importação e limpeza, sem jamais persistir texto em storage.
 */
export class EditorHistory {
  private readonly undoStack: EditorHistorySnapshot[] = [];
  private readonly redoStack: EditorHistorySnapshot[] = [];

  public pushSnapshot(canvas: HTMLElement, label: string): void {
    this.undoStack.push({ nodes: cloneCanvasNodes(canvas), label });
    if (this.undoStack.length > MAX_HISTORY_ENTRIES) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(canvas: HTMLElement): string | null {
    const previous = this.undoStack.pop();
    if (!previous) {
      return null;
    }
    this.redoStack.push({ nodes: cloneCanvasNodes(canvas), label: previous.label });
    restoreCanvasNodes(canvas, previous.nodes);
    return previous.label;
  }

  public redo(canvas: HTMLElement): string | null {
    const next = this.redoStack.pop();
    if (!next) {
      return null;
    }
    this.undoStack.push({ nodes: cloneCanvasNodes(canvas), label: next.label });
    restoreCanvasNodes(canvas, next.nodes);
    return next.label;
  }

  public clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
