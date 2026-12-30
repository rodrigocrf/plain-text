import { isEditorFontFamily, type ExportFormat } from '@/core/editor/document-model';

export interface EditorElements {
  readonly appShell: HTMLElement;
  readonly toggleDocsPanelBtn: HTMLButtonElement;
  readonly savedDocsCount: HTMLElement;
  readonly documentsPanel: HTMLElement;
  readonly autoSaveToggle: HTMLInputElement;
  readonly savedDocsList: HTMLUListElement;
  readonly savedDocsEmpty: HTMLElement;
  readonly clearSavedDocsBtn: HTMLButtonElement;
  readonly titleInput: HTMLInputElement;
  readonly newDocBtn: HTMLButtonElement;
  readonly importFileBtn: HTMLButtonElement;
  readonly importFileInput: HTMLInputElement;
  readonly reviseBtn: HTMLButtonElement;
  readonly reviseBtnLabel: HTMLElement;
  readonly reviseIssueBadge: HTMLElement;
  readonly undoRevisionBtn: HTMLButtonElement;
  readonly exportDropdown: HTMLElement;
  readonly exportMenuBtn: HTMLButtonElement;
  readonly exportMenu: HTMLElement;
  readonly copyPlainBtn: HTMLButtonElement;
  readonly printDocBtn: HTMLButtonElement;
  readonly toggleReviewPanelBtn: HTMLButtonElement;
  readonly themeToggleBtn: HTMLButtonElement | null;
  readonly openOptionsBtn: HTMLButtonElement;
  readonly undoBtn: HTMLButtonElement;
  readonly redoBtn: HTMLButtonElement;
  readonly blockFormatSelect: HTMLSelectElement;
  readonly fontFamilySelect: HTMLSelectElement;
  readonly fontSizeSelect: HTMLSelectElement;
  readonly fontSizeDecBtn: HTMLButtonElement;
  readonly fontSizeIncBtn: HTMLButtonElement;
  readonly banner: HTMLElement;
  readonly bannerText: HTMLElement;
  readonly progressBar: HTMLProgressElement;
  readonly bannerCancelBtn: HTMLButtonElement;
  readonly bannerUndoBtn: HTMLButtonElement;
  readonly bannerOptionsBtn: HTMLButtonElement;
  readonly bannerCloseBtn: HTMLButtonElement;
  readonly canvasViewport: HTMLElement;
  readonly paperSheet: HTMLElement;
  readonly canvas: HTMLElement;
  readonly reviewPanel: HTMLElement;
  readonly reviewCountPill: HTMLElement;
  readonly reviewProviderStatus: HTMLElement;
  readonly reviewNotice: HTMLElement;
  readonly reviewEmptyState: HTMLElement;
  readonly reviewIssueList: HTMLUListElement;
  readonly panelReviseAllBtn: HTMLButtonElement;
  readonly documentStats: HTMLElement;
  readonly proofreadStatusLabel: HTMLElement;
  readonly saveStatusLabel: HTMLElement;
  readonly exportFormatButtons: readonly HTMLButtonElement[];
  readonly formatCommandButtons: readonly HTMLButtonElement[];
  readonly alignButtons: readonly HTMLButtonElement[];
}

function getEl<T extends HTMLElement>(doc: Document, id: string, ctor: new () => T): T {
  const el = doc.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Elemento do editor ausente ou inválido: #${id}`);
  }
  return el;
}

function queryButtons(doc: Document, selector: string): readonly HTMLButtonElement[] {
  return Array.from(doc.querySelectorAll(selector)).filter(
    (node): node is HTMLButtonElement => node instanceof HTMLButtonElement
  );
}

function queryHeaderAndLibraryElements(doc: Document) {
  return {
    appShell: getEl(doc, 'editor-app-shell', HTMLElement),
    toggleDocsPanelBtn: getEl(doc, 'toggle-docs-panel-btn', HTMLButtonElement),
    savedDocsCount: getEl(doc, 'saved-docs-count', HTMLElement),
    documentsPanel: getEl(doc, 'documents-panel', HTMLElement),
    autoSaveToggle: getEl(doc, 'autosave-toggle', HTMLInputElement),
    savedDocsList: getEl(doc, 'saved-docs-list', HTMLUListElement),
    savedDocsEmpty: getEl(doc, 'saved-docs-empty', HTMLElement),
    clearSavedDocsBtn: getEl(doc, 'clear-saved-docs-btn', HTMLButtonElement),
    titleInput: getEl(doc, 'document-title-input', HTMLInputElement),
    newDocBtn: getEl(doc, 'new-doc-btn', HTMLButtonElement),
    importFileBtn: getEl(doc, 'import-file-btn', HTMLButtonElement),
    importFileInput: getEl(doc, 'import-file-input', HTMLInputElement),
    reviseBtn: getEl(doc, 'revise-btn', HTMLButtonElement),
    reviseBtnLabel: getEl(doc, 'revise-btn-label', HTMLElement),
    reviseIssueBadge: getEl(doc, 'revise-issue-badge', HTMLElement),
    undoRevisionBtn: getEl(doc, 'undo-revision-btn', HTMLButtonElement),
    exportDropdown: getEl(doc, 'export-dropdown', HTMLElement),
    exportMenuBtn: getEl(doc, 'export-menu-btn', HTMLButtonElement),
    exportMenu: getEl(doc, 'export-menu', HTMLElement),
    copyPlainBtn: getEl(doc, 'copy-plain-btn', HTMLButtonElement),
    printDocBtn: getEl(doc, 'print-doc-btn', HTMLButtonElement),
    toggleReviewPanelBtn: getEl(doc, 'toggle-review-panel-btn', HTMLButtonElement),
    themeToggleBtn: (() => {
      const el = doc.getElementById('theme-toggle-btn');
      return el instanceof HTMLButtonElement ? el : null;
    })(),
    openOptionsBtn: getEl(doc, 'open-options-btn', HTMLButtonElement),
  };
}

function queryToolbarAndWorkspaceElements(doc: Document) {
  return {
    undoBtn: getEl(doc, 'cmd-undo', HTMLButtonElement),
    redoBtn: getEl(doc, 'cmd-redo', HTMLButtonElement),
    blockFormatSelect: getEl(doc, 'block-format-select', HTMLSelectElement),
    fontFamilySelect: getEl(doc, 'font-family-select', HTMLSelectElement),
    fontSizeSelect: getEl(doc, 'font-size-select', HTMLSelectElement),
    fontSizeDecBtn: getEl(doc, 'font-size-dec-btn', HTMLButtonElement),
    fontSizeIncBtn: getEl(doc, 'font-size-inc-btn', HTMLButtonElement),
    banner: getEl(doc, 'editor-banner', HTMLElement),
    bannerText: getEl(doc, 'editor-banner-text', HTMLElement),
    progressBar: getEl(doc, 'editor-progress-bar', HTMLProgressElement),
    bannerCancelBtn: getEl(doc, 'banner-cancel-btn', HTMLButtonElement),
    bannerUndoBtn: getEl(doc, 'banner-undo-btn', HTMLButtonElement),
    bannerOptionsBtn: getEl(doc, 'banner-options-btn', HTMLButtonElement),
    bannerCloseBtn: getEl(doc, 'banner-close-btn', HTMLButtonElement),
    canvasViewport: getEl(doc, 'canvas-viewport', HTMLElement),
    paperSheet: getEl(doc, 'paper-sheet', HTMLElement),
    canvas: getEl(doc, 'editor-canvas', HTMLElement),
    reviewPanel: getEl(doc, 'review-panel', HTMLElement),
    reviewCountPill: getEl(doc, 'review-count-pill', HTMLElement),
    reviewProviderStatus: getEl(doc, 'review-provider-status', HTMLElement),
    reviewNotice: getEl(doc, 'review-notice', HTMLElement),
    reviewEmptyState: getEl(doc, 'review-empty-state', HTMLElement),
    reviewIssueList: getEl(doc, 'review-issue-list', HTMLUListElement),
    panelReviseAllBtn: getEl(doc, 'panel-revise-all-btn', HTMLButtonElement),
    documentStats: getEl(doc, 'document-stats', HTMLElement),
    proofreadStatusLabel: getEl(doc, 'proofread-status-label', HTMLElement),
    saveStatusLabel: getEl(doc, 'save-status-label', HTMLElement),
    exportFormatButtons: queryButtons(doc, '[data-export-format]'),
    formatCommandButtons: queryButtons(doc, '[data-cmd]'),
    alignButtons: queryButtons(doc, '[data-align]'),
  };
}

export function queryEditorElements(doc: Document): EditorElements {
  return {
    ...queryHeaderAndLibraryElements(doc),
    ...queryToolbarAndWorkspaceElements(doc),
  };
}

export function isExportFormat(value: string | null): value is ExportFormat {
  return (
    value === 'pdf' || value === 'docx' || value === 'txt' || value === 'md' || value === 'html'
  );
}

export { isEditorFontFamily };
