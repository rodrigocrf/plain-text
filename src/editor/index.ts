import {
  computeDocumentStats,
  DEFAULT_DOCUMENT_TITLE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE_PT,
  EDITOR_FONT_SIZE_OPTIONS,
  getFontFamilyOption,
  normalizeDocumentTitle,
  normalizeFontSizePt,
  type EditorFontFamily,
  type ExportFormat,
} from '@/core/editor/document-model';
import { exportDocument } from '@/core/export/index';
import { computeCorrectedSpansFromDiff } from '@/core/text/text-diff-hunks';
import {
  mapAnalysisSpansToRaw,
  normalizeComparableText,
  prepareTextForAnalysis,
} from '@/core/text/text-normalization';
import {
  CORRECTION_HIGHLIGHT_DURATION_MS,
  DEFAULT_CORRECTION_SHORTCUT,
  DEFAULT_THEME_MODE,
  EDITOR_AI_PREVIEW_MAX_CHARS,
  MOUSE_SUPPRESSION_WINDOW_MS,
  REALTIME_AI_PREVIEW_DEBOUNCE_MS,
  REALTIME_AI_PREVIEW_MIN_CHARS,
  REALTIME_SPELLCHECK_DEBOUNCE_MS,
  type ColorVisionProfile,
  type CorrectionShortcutId,
  type CustomShortcutBinding,
  type ThemeMode,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import type { SpellcheckWordSpan } from '@/shared/messages';
import {
  formatShortcutHint,
  isMouseShortcutActive,
  isTabShortcutActive,
  matchesCorrectionShortcut,
  matchesMouseCorrectionShortcut,
} from '@/shared/shortcut';
import { DEFAULT_EXTENSION_SETTINGS, STORAGE_KEYS } from '@/shared/storage-schema';
import {
  applyThemeToElement,
  getNextToggledThemeMode,
  resolveEffectiveTheme,
  watchSystemThemeChange,
} from '@/shared/theme';
import {
  buildSavedDocumentRecord,
  createBrowserDocumentRepository,
  loadEditorAutoSavePreference,
  saveEditorAutoSavePreference,
  type DocumentRepository,
  type SavedDocumentRecord,
} from '@/editor/document-storage';
import {
  applyInlineFontStyleToRange,
  ensureInitialParagraph,
  extractDocumentModel,
  populateCanvasFromPlainText,
  readInlineFontStyleAtCaret,
  renderDocumentModelToCanvas,
  sanitizeHtmlToFragment,
} from '@/editor/dom-serializer';
import { createChromeEditorClient, type EditorClient } from '@/editor/editor-client';
import {
  isEditorFontFamily,
  isExportFormat,
  queryEditorElements,
  type EditorElements,
} from '@/editor/editor-elements';
import { EditorHistory } from '@/editor/editor-history';
import { EditorVisualOverlay } from '@/editor/editor-overlay';
import { createBrowserFileExportAdapter, type FileExportAdapter } from '@/editor/file-downloader';
import {
  reviseUnlimitedText,
  spellcheckUnlimitedText,
  type UnlimitedRevisionProgress,
} from '@/editor/revision-orchestrator';
import {
  applyReplacementToSelectionRange,
  applySingleIssueFix,
  applyTextDiffToEditorCanvas,
  collectEditorTextSegments,
  createEditorRangeForSpan,
  readEditorPlainText,
} from '@/editor/rich-text-applier';
import {
  applyColorVisionThemeVars,
  formatEditorRevisionError,
  queryDocumentCommandState,
  queryDocumentCommandValue,
  renderReviewIssuesList,
  renderSavedDocumentsList,
  runDocumentCommand,
} from '@/editor/ui-helpers';

const ALIGN_COMMANDS: Readonly<Record<string, string>> = {
  left: 'justifyLeft',
  center: 'justifyCenter',
  right: 'justifyRight',
  justify: 'justifyFull',
};

const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 800;
const DEFAULT_BANNER_AUTO_DISMISS_MS = 7_000;

export interface EditorPageInitOptions {
  readonly doc?: Document;
  readonly win?: Window;
  readonly client?: EditorClient;
  readonly fileAdapter?: FileExportAdapter;
  readonly documentRepository?: DocumentRepository;
  readonly initialAutoSaveEnabled?: boolean;
  readonly spellcheckDebounceMs?: number;
  readonly aiPreviewDebounceMs?: number;
  readonly autoSaveDebounceMs?: number;
  readonly highlightDurationMs?: number;
  readonly bannerAutoDismissMs?: number;
  readonly batchMaxChars?: number;
}

interface BannerOptions {
  readonly variant: 'info' | 'loading' | 'success' | 'error';
  readonly message: string;
  readonly progressPercent?: number;
  readonly showCancel?: boolean;
  readonly showUndo?: boolean;
  readonly showOptions?: boolean;
  readonly autoDismissMs?: number | null;
}

interface CachedAiPreview {
  readonly analysisText: string;
  readonly correctedText: string;
}

function getChromeStorageOnChanged(): typeof chrome.storage.onChanged | null {
  const maybeChrome: unknown = Reflect.get(globalThis, 'chrome');
  if (typeof maybeChrome !== 'object' || maybeChrome === null) {
    return null;
  }
  const maybeStorage: unknown = Reflect.get(maybeChrome, 'storage');
  if (typeof maybeStorage !== 'object' || maybeStorage === null) {
    return null;
  }
  const maybeChanged: unknown = Reflect.get(maybeStorage, 'onChanged');
  if (
    typeof maybeChanged !== 'object' ||
    maybeChanged === null ||
    typeof Reflect.get(maybeChanged, 'addListener') !== 'function'
  ) {
    return null;
  }
  return chrome.storage.onChanged;
}

function formatStatsSummary(text: string): string {
  const stats = computeDocumentStats(text);
  const wordsLabel = stats.words === 1 ? '1 palavra' : `${String(stats.words)} palavras`;
  const charsLabel =
    stats.characters === 1 ? '1 caractere' : `${String(stats.characters)} caracteres`;
  const paraLabel =
    stats.paragraphs === 1 ? '1 parágrafo' : `${String(stats.paragraphs)} parágrafos`;
  if (stats.readingTimeMinutes > 0) {
    return `${wordsLabel}, ${charsLabel}, ${paraLabel} (~${String(stats.readingTimeMinutes)} min de leitura)`;
  }
  return `${wordsLabel}, ${charsLabel}, ${paraLabel}`;
}

function extractSelectionInsideCanvas(canvas: HTMLElement, win: Window): Range | null {
  const sel = win.getSelection();
  if (!sel || sel.rangeCount === 0) {
    return null;
  }
  const range = sel.getRangeAt(0);
  if (
    range.collapsed ||
    !canvas.contains(range.startContainer) ||
    !canvas.contains(range.endContainer)
  ) {
    return null;
  }
  return range.cloneRange();
}

function formatCorrectionBanner(count: number): string {
  if (count <= 0) {
    return 'Revisão concluída: nenhum ajuste necessário.';
  }
  return count === 1
    ? '1 correção aplicada ao texto.'
    : `${String(count)} correções aplicadas ao texto.`;
}

function deriveTitleFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.(?:txt|md|markdown)$/i, '').replace(/[-_]+/g, ' ');
  return normalizeDocumentTitle(withoutExt);
}

function formatTimeHm(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function stepFontSizePt(currentPt: number, delta: -1 | 1): number {
  let closestIdx = 0;
  let smallestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < EDITOR_FONT_SIZE_OPTIONS.length; i += 1) {
    const candidate = EDITOR_FONT_SIZE_OPTIONS[i] ?? DEFAULT_FONT_SIZE_PT;
    const diff = Math.abs(candidate - currentPt);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closestIdx = i;
    }
  }
  const nextIdx = Math.min(EDITOR_FONT_SIZE_OPTIONS.length - 1, Math.max(0, closestIdx + delta));
  return EDITOR_FONT_SIZE_OPTIONS[nextIdx] ?? currentPt;
}

interface EditorTimings {
  readonly spellcheckDebounceMs: number;
  readonly aiPreviewDebounceMs: number;
  readonly autoSaveDebounceMs: number;
  readonly highlightDurationMs: number;
  readonly bannerAutoDismissMs: number;
  readonly batchMaxChars: number | undefined;
}

function resolveEditorTimings(options: EditorPageInitOptions): EditorTimings {
  return {
    spellcheckDebounceMs: options.spellcheckDebounceMs ?? REALTIME_SPELLCHECK_DEBOUNCE_MS,
    aiPreviewDebounceMs: options.aiPreviewDebounceMs ?? REALTIME_AI_PREVIEW_DEBOUNCE_MS,
    autoSaveDebounceMs: options.autoSaveDebounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS,
    highlightDurationMs: options.highlightDurationMs ?? CORRECTION_HIGHLIGHT_DURATION_MS,
    bannerAutoDismissMs: options.bannerAutoDismissMs ?? DEFAULT_BANNER_AUTO_DISMISS_MS,
    batchMaxChars: options.batchMaxChars,
  };
}

function createEditorResizeObserver(onResize: () => void): ResizeObserver | null {
  return typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
}

class EditorController {
  private readonly doc: Document;
  private readonly win: Window;
  private readonly els: EditorElements;
  private readonly client: EditorClient;
  private readonly fileAdapter: FileExportAdapter;
  private readonly docRepo: DocumentRepository;
  private readonly history = new EditorHistory();
  private readonly overlay: EditorVisualOverlay;
  private readonly resizeObserver: ResizeObserver | null;

  private readonly spellcheckDebounceMs: number;
  private readonly aiPreviewDebounceMs: number;
  private readonly autoSaveDebounceMs: number;
  private readonly highlightDurationMs: number;
  private readonly bannerAutoDismissMs: number;
  private readonly batchMaxChars: number | undefined;
  private readonly explicitAutoSaveOpt: boolean | undefined;

  private currentDocId: string = crypto.randomUUID();
  private currentDocCreatedAt: string | undefined;
  private savedDocuments: readonly SavedDocumentRecord[] = [];
  private autoSaveEnabled = true;

  private fontFamily: EditorFontFamily = DEFAULT_FONT_FAMILY;
  private fontSizePt: number = DEFAULT_FONT_SIZE_PT;
  private colorVisionProfile: ColorVisionProfile = DEFAULT_EXTENSION_SETTINGS.colorVisionProfile;
  private realtimeSpellcheckEnabled: boolean = DEFAULT_EXTENSION_SETTINGS.realtimeSpellcheckEnabled;
  private realtimeAiPreviewEnabled: boolean = DEFAULT_EXTENSION_SETTINGS.realtimeAiPreviewEnabled;
  private correctionShortcut: CorrectionShortcutId = DEFAULT_CORRECTION_SHORTCUT;
  private customCorrectionShortcut: CustomShortcutBinding | null = null;
  private themeMode: ThemeMode = DEFAULT_THEME_MODE;
  private stopWatchingSystemTheme: (() => void) | null = null;
  private hasConsentForActiveProvider = false;

  private isRevising = false;
  private isDirty = false;
  private contentVersion = 0;
  private activeRevisionController: AbortController | null = null;
  private spellcheckAbortController: AbortController | null = null;
  private spellcheckTimer: ReturnType<typeof setTimeout> | null = null;
  private aiPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private bannerDismissTimer: ReturnType<typeof setTimeout> | null = null;
  private bannerAutoDismissPendingMs: number | null = null;
  private highlightFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private highlightClearTimer: ReturnType<typeof setTimeout> | null = null;
  private overlayRafId: number | null = null;
  private spellcheckSeq = 0;
  private aiPreviewSeq = 0;
  private suppressedMouseButton: number | null = null;
  private suppressMouseUntilMs = 0;

  private lastAnalyzedRawText = '';
  private currentIssues: readonly SpellcheckWordSpan[] = [];
  private cachedAiPreview: CachedAiPreview | null = null;
  private verifiedClean = false;

  constructor(options: EditorPageInitOptions) {
    this.doc = options.doc ?? document;
    this.win = options.win ?? this.doc.defaultView ?? window;
    this.els = queryEditorElements(this.doc);
    this.client = options.client ?? createChromeEditorClient();
    this.fileAdapter = options.fileAdapter ?? createBrowserFileExportAdapter(this.doc, this.win);
    this.docRepo = options.documentRepository ?? createBrowserDocumentRepository(this.win);
    this.explicitAutoSaveOpt = options.initialAutoSaveEnabled;
    const timings = resolveEditorTimings(options);
    this.spellcheckDebounceMs = timings.spellcheckDebounceMs;
    this.aiPreviewDebounceMs = timings.aiPreviewDebounceMs;
    this.autoSaveDebounceMs = timings.autoSaveDebounceMs;
    this.highlightDurationMs = timings.highlightDurationMs;
    this.bannerAutoDismissMs = timings.bannerAutoDismissMs;
    this.batchMaxChars = timings.batchMaxChars;

    this.overlay = new EditorVisualOverlay(
      this.els.appShell,
      this.els.canvasViewport,
      this.els.canvas,
      {
        onApplyIssue: (span) => {
          this.applySinglePanelSuggestion(span);
        },
      },
      this.doc,
      this.win
    );
    this.resizeObserver = createEditorResizeObserver(() => {
      this.scheduleOverlayRefresh();
    });
  }

  public async init(): Promise<void> {
    ensureInitialParagraph(this.els.canvas, this.doc);
    this.applyPaperTypography();
    this.applyCurrentTheme();
    applyColorVisionThemeVars(this.els.appShell, this.colorVisionProfile);
    this.bindEvents();
    this.stopWatchingSystemTheme = watchSystemThemeChange(this.win, () => {
      this.applyCurrentTheme();
    });
    this.resizeObserver?.observe(this.els.canvas);
    this.resizeObserver?.observe(this.els.canvasViewport);

    this.autoSaveEnabled =
      this.explicitAutoSaveOpt !== undefined
        ? this.explicitAutoSaveOpt
        : await loadEditorAutoSavePreference();
    this.els.autoSaveToggle.checked = this.autoSaveEnabled;
    this.updateSaveStatusLabel(
      this.autoSaveEnabled ? 'Salvamento local ativo' : 'Apenas em memória'
    );

    await this.loadConfig();
    await this.refreshSavedDocumentsList();
    const hadHandoff = await this.consumeInitialDraftIfPresent();
    if (!hadHandoff) {
      this.restoreMostRecentDocumentIfAvailable();
    }
    this.syncDocumentMetricsAndUi();
    void this.client.warmup();
  }

  public destroy(): void {
    this.clearAnalysisTimers();
    this.clearHighlightTimers();
    this.clearAutoSaveTimer();
    this.clearBannerDismissTimer();
    if (this.overlayRafId !== null) {
      this.win.cancelAnimationFrame(this.overlayRafId);
      this.overlayRafId = null;
    }
    this.activeRevisionController?.abort();
    this.spellcheckAbortController?.abort();
    this.resizeObserver?.disconnect();
    this.stopWatchingSystemTheme?.();
    this.stopWatchingSystemTheme = null;
    this.overlay.destroy();
    getChromeStorageOnChanged()?.removeListener(this.handleStorageChanged);
    this.doc.removeEventListener('selectionchange', this.handleSelectionChange);
    this.doc.removeEventListener('click', this.handleDocumentClick);
    this.doc.removeEventListener('keydown', this.handleGlobalKeyDown);
    this.doc.removeEventListener('mousedown', this.handleDocumentMouseDown, true);
    this.doc.removeEventListener('mouseup', this.handleSuppressedMouseFollowup, true);
    this.doc.removeEventListener('auxclick', this.handleSuppressedMouseFollowup, true);
    this.doc.removeEventListener('contextmenu', this.handleSuppressedMouseFollowup, true);
    this.win.removeEventListener('resize', this.handleViewportScrollOrResize);
    this.win.removeEventListener('beforeunload', this.handleBeforeUnload);
  }

  private clearAnalysisTimers(): void {
    if (this.spellcheckTimer !== null) {
      clearTimeout(this.spellcheckTimer);
      this.spellcheckTimer = null;
    }
    if (this.aiPreviewTimer !== null) {
      clearTimeout(this.aiPreviewTimer);
      this.aiPreviewTimer = null;
    }
  }

  private clearHighlightTimers(): void {
    if (this.highlightFadeTimer !== null) {
      clearTimeout(this.highlightFadeTimer);
      this.highlightFadeTimer = null;
    }
    if (this.highlightClearTimer !== null) {
      clearTimeout(this.highlightClearTimer);
      this.highlightClearTimer = null;
    }
  }

  private clearAutoSaveTimer(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
  }

  private clearBannerDismissTimer(): void {
    if (this.bannerDismissTimer !== null) {
      clearTimeout(this.bannerDismissTimer);
      this.bannerDismissTimer = null;
    }
  }

  private scheduleBannerAutoDismiss(delayMs: number): void {
    this.clearBannerDismissTimer();
    this.bannerAutoDismissPendingMs = delayMs;
    this.bannerDismissTimer = setTimeout(() => {
      this.bannerDismissTimer = null;
      this.hideBanner();
    }, delayMs);
  }

  private scheduleOverlayRefresh(): void {
    if (this.overlayRafId !== null) {
      return;
    }
    this.overlayRafId = this.win.requestAnimationFrame(() => {
      this.overlayRafId = null;
      this.overlay.refreshGeometry();
    });
  }

  private readonly handleViewportScrollOrResize = (): void => {
    this.scheduleOverlayRefresh();
  };

  private bindEvents(): void {
    this.bindHeaderAndLibraryActions();
    this.bindToolbarActions();
    this.bindExportAndBannerActions();
    this.bindCanvasAndGlobalListeners();
  }

  private bindHeaderAndLibraryActions(): void {
    this.els.toggleDocsPanelBtn.addEventListener('click', () => {
      this.toggleDocumentsPanel();
    });
    this.els.autoSaveToggle.addEventListener('change', () => {
      void this.handleAutoSaveToggle(this.els.autoSaveToggle.checked);
    });
    this.els.clearSavedDocsBtn.addEventListener('click', () => {
      void this.handleClearAllSavedDocuments();
    });
    this.els.titleInput.addEventListener('input', () => {
      const title = normalizeDocumentTitle(this.els.titleInput.value);
      this.doc.title = `${title} — Plain Text`;
      this.isDirty = true;
      this.scheduleAutoSave();
    });
    this.els.newDocBtn.addEventListener('click', () => {
      void this.handleNewDocument();
    });
    this.els.importFileBtn.addEventListener('click', () => {
      this.els.importFileInput.click();
    });
    this.els.importFileInput.addEventListener('change', () => {
      void this.handleImportFile();
    });
    this.bindRevisionAndPanelButtons();
  }

  private bindRevisionAndPanelButtons(): void {
    this.els.reviseBtn.addEventListener('click', () => {
      void this.handleReviseRequest(false);
    });
    this.els.panelReviseAllBtn.addEventListener('click', () => {
      void this.handleReviseRequest(true);
    });
    this.els.undoRevisionBtn.addEventListener('click', () => {
      this.handleUndoAction();
    });
    this.els.toggleReviewPanelBtn.addEventListener('click', () => {
      this.toggleReviewPanel();
    });
    this.els.themeToggleBtn?.addEventListener('click', () => {
      this.handleToggleThemeMode();
    });
    this.els.openOptionsBtn.addEventListener('click', () => {
      void this.client.openOptions();
    });
  }

  private applyCurrentTheme(): void {
    const resolved = applyThemeToElement(this.doc.documentElement, this.themeMode, this.win);
    const btn = this.els.themeToggleBtn;
    if (!btn) {
      return;
    }
    const nextLabel =
      resolved === 'dark' ? 'Alternar para modo claro' : 'Alternar para modo escuro';
    btn.setAttribute('aria-label', nextLabel);
    btn.title = nextLabel;
    btn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
  }

  private handleToggleThemeMode(): void {
    const current = resolveEffectiveTheme(this.themeMode, this.win);
    const next = getNextToggledThemeMode(current);
    this.themeMode = next;
    this.applyCurrentTheme();
    void this.client.saveThemeMode?.(next);
  }

  private bindToolbarActions(): void {
    this.els.undoBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.els.undoBtn.addEventListener('click', () => {
      this.handleUndoAction();
    });
    this.els.redoBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.els.redoBtn.addEventListener('click', () => {
      this.handleRedoAction();
    });
    this.bindSelectControls();
    this.bindFormatAndAlignButtons();
  }

  private bindSelectControls(): void {
    this.els.blockFormatSelect.addEventListener('change', () => {
      this.applyBlockStyle(this.els.blockFormatSelect.value);
    });
    this.els.fontFamilySelect.addEventListener('change', () => {
      const val = this.els.fontFamilySelect.value;
      if (isEditorFontFamily(val)) {
        this.handleFontFamilySelected(val);
      }
    });
    this.els.fontSizeSelect.addEventListener('change', () => {
      this.handleFontSizeSelected(normalizeFontSizePt(this.els.fontSizeSelect.value));
    });
    this.els.fontSizeDecBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.els.fontSizeDecBtn.addEventListener('click', () => {
      const current = normalizeFontSizePt(this.els.fontSizeSelect.value);
      this.handleFontSizeSelected(stepFontSizePt(current, -1));
    });
    this.els.fontSizeIncBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.els.fontSizeIncBtn.addEventListener('click', () => {
      const current = normalizeFontSizePt(this.els.fontSizeSelect.value);
      this.handleFontSizeSelected(stepFontSizePt(current, 1));
    });
  }

  private bindFormatAndAlignButtons(): void {
    for (const btn of this.els.formatCommandButtons) {
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
      });
      btn.addEventListener('click', () => {
        const cmd = btn.getAttribute('data-cmd');
        if (cmd) {
          this.applyExecCommand(cmd);
        }
      });
    }
    for (const btn of this.els.alignButtons) {
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
      });
      btn.addEventListener('click', () => {
        const align = btn.getAttribute('data-align');
        const cmd = align ? ALIGN_COMMANDS[align] : undefined;
        if (cmd) {
          this.applyExecCommand(cmd);
        }
      });
    }
  }

  private bindExportAndBannerActions(): void {
    this.els.exportMenuBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.setExportMenuOpen(this.els.exportMenu.hidden);
    });
    for (const btn of this.els.exportFormatButtons) {
      btn.addEventListener('click', () => {
        const format = btn.getAttribute('data-export-format');
        if (isExportFormat(format)) {
          this.handleExportFormat(format);
        }
      });
    }
    this.els.copyPlainBtn.addEventListener('click', () => {
      void this.handleCopyPlainText();
    });
    this.els.printDocBtn.addEventListener('click', () => {
      this.setExportMenuOpen(false);
      this.fileAdapter.print();
    });
    this.els.bannerCancelBtn.addEventListener('click', () => {
      this.activeRevisionController?.abort();
    });
    this.els.bannerUndoBtn.addEventListener('click', () => {
      this.handleUndoAction();
      this.hideBanner();
    });
    this.els.bannerOptionsBtn.addEventListener('click', () => {
      void this.client.openOptions();
    });
    this.els.bannerCloseBtn.addEventListener('click', () => {
      this.hideBanner();
    });
    this.bindBannerHoverPause();
  }

  private bindBannerHoverPause(): void {
    this.els.banner.addEventListener('mouseenter', () => {
      this.clearBannerDismissTimer();
    });
    this.els.banner.addEventListener('mouseleave', () => {
      if (!this.els.banner.hidden && this.bannerAutoDismissPendingMs !== null) {
        this.scheduleBannerAutoDismiss(this.bannerAutoDismissPendingMs);
      }
    });
  }

  private bindCanvasAndGlobalListeners(): void {
    this.els.canvas.addEventListener('input', () => {
      this.handleCanvasContentChanged();
    });
    this.els.canvas.addEventListener('paste', (event) => {
      this.handleSafePaste(event);
    });
    this.els.canvas.addEventListener(
      'mousemove',
      (event) => {
        this.overlay.handlePointerMove(event.clientX, event.clientY);
      },
      { passive: true }
    );
    this.els.canvasViewport.addEventListener('scroll', this.handleViewportScrollOrResize, {
      passive: true,
    });
    this.win.addEventListener('resize', this.handleViewportScrollOrResize, { passive: true });
    this.doc.addEventListener('selectionchange', this.handleSelectionChange);
    this.doc.addEventListener('click', this.handleDocumentClick);
    this.doc.addEventListener('keydown', this.handleGlobalKeyDown);
    this.doc.addEventListener('mousedown', this.handleDocumentMouseDown, true);
    this.doc.addEventListener('mouseup', this.handleSuppressedMouseFollowup, true);
    this.doc.addEventListener('auxclick', this.handleSuppressedMouseFollowup, true);
    this.doc.addEventListener('contextmenu', this.handleSuppressedMouseFollowup, true);
    this.win.addEventListener('beforeunload', this.handleBeforeUnload);
    getChromeStorageOnChanged()?.addListener(this.handleStorageChanged);
  }

  private readonly handleStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ): void => {
    if (areaName !== 'local') {
      return;
    }
    if (STORAGE_KEYS.settings in changes || STORAGE_KEYS.geminiApiKey in changes) {
      void this.loadConfig();
    }
  };

  private readonly handleBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.autoSaveEnabled) {
      return;
    }
    if (!this.isDirty || readEditorPlainText(this.els.canvas).trim().length === 0) {
      return;
    }
    event.preventDefault();
  };

  private readonly handleDocumentClick = (event: MouseEvent): void => {
    if (this.els.exportMenu.hidden) {
      return;
    }
    if (event.target instanceof Node && this.els.exportDropdown.contains(event.target)) {
      return;
    }
    this.setExportMenuOpen(false);
  };

  private isReviseKeyboardShortcut(event: KeyboardEvent): boolean {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'r') {
      return true;
    }
    if (!matchesCorrectionShortcut(event, this.correctionShortcut, this.customCorrectionShortcut)) {
      return false;
    }
    const target = event.target;
    if (!(target instanceof Node) || !this.els.canvas.contains(target)) {
      return false;
    }
    if (isTabShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)) {
      return !this.verifiedClean && readEditorPlainText(this.els.canvas).trim().length > 0;
    }
    return true;
  }

  private isHistoryUndoShortcut(event: KeyboardEvent): boolean {
    return (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'z' &&
      this.history.canUndo()
    );
  }

  private readonly handleGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.overlay.hideHoverCard();
      if (!this.els.exportMenu.hidden) {
        this.setExportMenuOpen(false);
      }
      return;
    }
    if (this.isReviseKeyboardShortcut(event)) {
      event.preventDefault();
      if (!event.repeat) {
        void this.handleReviseRequest(false);
      }
      return;
    }
    if (this.isHistoryUndoShortcut(event)) {
      event.preventDefault();
      this.handleUndoAction();
    }
  };

  private readonly handleDocumentMouseDown = (event: MouseEvent): void => {
    if (!isMouseShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)) {
      return;
    }
    if (
      !matchesMouseCorrectionShortcut(event, this.correctionShortcut, this.customCorrectionShortcut)
    ) {
      return;
    }
    if (!(event.target instanceof Node) || !this.els.canvas.contains(event.target)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.suppressedMouseButton = event.button;
    this.suppressMouseUntilMs = Date.now() + MOUSE_SUPPRESSION_WINDOW_MS;
    void this.handleReviseRequest(false);
  };

  private readonly handleSuppressedMouseFollowup = (event: MouseEvent): void => {
    if (this.suppressedMouseButton === null) {
      return;
    }
    if (Date.now() > this.suppressMouseUntilMs) {
      this.suppressedMouseButton = null;
      return;
    }
    if (event.type === 'contextmenu' || event.button === this.suppressedMouseButton) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private readonly handleSelectionChange = (): void => {
    const selectionRange = extractSelectionInsideCanvas(this.els.canvas, this.win);
    const hasSelection = selectionRange !== null && selectionRange.toString().trim().length > 0;
    this.els.reviseBtnLabel.textContent = hasSelection ? 'Corrigir seleção' : 'Corrigir texto';
    this.syncToolbarPressedStates();
    this.syncFontToolbarFromCaret();
  };

  private syncFontToolbarFromCaret(): void {
    const active = readInlineFontStyleAtCaret(this.els.canvas, this.win, {
      fontFamily: this.fontFamily,
      fontSizePt: this.fontSizePt,
    });
    this.els.fontFamilySelect.value = active.fontFamily;
    this.els.fontSizeSelect.value = String(active.fontSizePt);
  }

  private syncBlockFormatSelect(): void {
    const rawBlock = queryDocumentCommandValue(this.doc, 'formatBlock')
      .toLowerCase()
      .replace(/[<>]/g, '');
    const knownHeadings = new Set(['h1', 'h2', 'h3', 'blockquote']);
    if (knownHeadings.has(rawBlock)) {
      this.els.blockFormatSelect.value = rawBlock;
    } else if (rawBlock === 'p' || rawBlock === 'div' || rawBlock === '') {
      this.els.blockFormatSelect.value = 'p';
    }
  }

  private syncToolbarPressedStates(): void {
    for (const btn of this.els.formatCommandButtons) {
      const cmd = btn.getAttribute('data-cmd');
      if (cmd && cmd !== 'removeFormat') {
        btn.setAttribute(
          'aria-pressed',
          queryDocumentCommandState(this.doc, cmd) ? 'true' : 'false'
        );
      }
    }
    for (const btn of this.els.alignButtons) {
      const align = btn.getAttribute('data-align');
      const cmd = align ? ALIGN_COMMANDS[align] : undefined;
      if (cmd) {
        btn.setAttribute(
          'aria-pressed',
          queryDocumentCommandState(this.doc, cmd) ? 'true' : 'false'
        );
      }
    }
    this.syncBlockFormatSelect();
  }

  private applyPaperTypography(): void {
    const fontOpt = getFontFamilyOption(this.fontFamily);
    this.els.paperSheet.setAttribute('data-font', this.fontFamily);
    this.els.paperSheet.setAttribute('data-size-pt', String(this.fontSizePt));
    this.els.paperSheet.style.fontFamily = fontOpt.cssStack;
    this.els.paperSheet.style.fontSize = `${String(this.fontSizePt)}pt`;
    this.els.fontFamilySelect.value = this.fontFamily;
    this.els.fontSizeSelect.value = String(this.fontSizePt);
  }

  private handleFontFamilySelected(nextFamily: EditorFontFamily): void {
    const selRange = extractSelectionInsideCanvas(this.els.canvas, this.win);
    if (selRange && selRange.toString().trim().length > 0) {
      this.history.pushSnapshot(this.els.canvas, 'tipo de fonte');
      applyInlineFontStyleToRange(this.els.canvas, selRange, { fontFamily: nextFamily }, this.doc);
      this.handleCanvasContentChanged();
      return;
    }
    this.fontFamily = nextFamily;
    this.applyPaperTypography();
    this.isDirty = true;
    this.scheduleAutoSave();
    this.scheduleOverlayRefresh();
  }

  private handleFontSizeSelected(nextSizePt: number): void {
    const clamped = normalizeFontSizePt(nextSizePt);
    const selRange = extractSelectionInsideCanvas(this.els.canvas, this.win);
    if (selRange && selRange.toString().trim().length > 0) {
      this.history.pushSnapshot(this.els.canvas, 'tamanho da fonte');
      applyInlineFontStyleToRange(this.els.canvas, selRange, { fontSizePt: clamped }, this.doc);
      this.els.fontSizeSelect.value = String(clamped);
      this.handleCanvasContentChanged();
      return;
    }
    this.fontSizePt = clamped;
    this.applyPaperTypography();
    this.isDirty = true;
    this.scheduleAutoSave();
    this.scheduleOverlayRefresh();
  }

  private async loadConfig(): Promise<void> {
    const cfg = await this.client.getPublicConfig();
    if (cfg) {
      this.colorVisionProfile = cfg.colorVisionProfile;
      this.realtimeSpellcheckEnabled = cfg.realtimeSpellcheckEnabled;
      this.realtimeAiPreviewEnabled = cfg.realtimeAiPreviewEnabled;
      this.hasConsentForActiveProvider = cfg.hasConsentForActiveProvider;
      this.correctionShortcut = cfg.correctionShortcut;
      this.customCorrectionShortcut = cfg.customCorrectionShortcut;
      this.themeMode = cfg.themeMode;
    }
    this.applyCurrentTheme();
    applyColorVisionThemeVars(this.els.appShell, this.colorVisionProfile);
    this.overlay.setColorVisionProfile(this.colorVisionProfile);
    this.syncShortcutCopy();
    this.updateProviderStatusCopy();
    if (readEditorPlainText(this.els.canvas).trim().length > 0) {
      this.scheduleLiveAnalysis(0);
    }
  }

  private syncShortcutCopy(): void {
    const hint = formatShortcutHint(this.correctionShortcut, this.customCorrectionShortcut);
    if (hint) {
      const verb = isMouseShortcutActive(this.correctionShortcut, this.customCorrectionShortcut)
        ? 'use'
        : 'aperte';
      this.overlay.setFooterHint(`Clique em Aplicar ou ${verb} ${hint} para corrigir tudo`);
      this.els.reviseBtn.title = `Corrigir texto (${hint} ou Ctrl+Shift+R)`;
      return;
    }
    this.overlay.setFooterHint('Clique em Aplicar ou em Corrigir texto');
    this.els.reviseBtn.title = 'Corrigir texto (Ctrl+Shift+R)';
  }

  private updateProviderStatusCopy(): void {
    if (this.hasConsentForActiveProvider) {
      this.els.reviewProviderStatus.textContent = this.realtimeAiPreviewEnabled
        ? 'IA Gemini ativa (sublinhado, pré-análise no hover e revisão completa).'
        : 'IA Gemini ativa sob demanda (verificação offline em tempo real).';
      return;
    }
    this.els.reviewProviderStatus.textContent =
      'Modo ortografia offline ativo. Configure a chave Gemini e o consentimento LGPD para revisão completa por IA.';
  }

  private async consumeInitialDraftIfPresent(): Promise<boolean> {
    const params = new URLSearchParams(this.win.location.search);
    const token = params.get('handoff');
    if (!token) {
      return false;
    }
    try {
      this.win.history.replaceState(null, '', this.win.location.pathname);
    } catch {
      logSafe('warn', { event: 'editor_replace_state_skipped' });
    }
    const text = await this.client.consumeDraft(token);
    if (text && text.trim().length > 0) {
      this.currentDocId = crypto.randomUUID();
      this.currentDocCreatedAt = undefined;
      populateCanvasFromPlainText(this.els.canvas, text, this.doc);
      this.isDirty = true;
      this.showBanner({
        variant: 'info',
        message: 'Texto importado do site para o Editor. Revise e salve quando quiser.',
      });
      this.scheduleLiveAnalysis(0);
      this.scheduleAutoSave();
      return true;
    }
    return false;
  }

  private restoreMostRecentDocumentIfAvailable(): void {
    if (!this.autoSaveEnabled || this.savedDocuments.length === 0) {
      return;
    }
    const latest = this.savedDocuments[0];
    if (latest) {
      this.loadDocumentRecordIntoCanvas(latest, false);
    }
  }

  private loadDocumentRecordIntoCanvas(record: SavedDocumentRecord, announce: boolean): void {
    this.clearAnalysisTimers();
    this.clearHighlightTimers();
    this.clearAutoSaveTimer();
    this.history.clear();
    this.currentDocId = record.id;
    this.currentDocCreatedAt = record.createdAt;
    this.fontFamily = record.model.fontFamily;
    this.fontSizePt = record.model.fontSizePt;
    this.els.titleInput.value = record.title;
    this.doc.title = `${record.title} — Plain Text`;
    this.applyPaperTypography();
    renderDocumentModelToCanvas(this.els.canvas, record.model, this.doc);
    this.els.undoRevisionBtn.hidden = true;
    this.isDirty = false;
    this.contentVersion += 1;
    this.cachedAiPreview = null;
    this.verifiedClean = false;
    this.overlay.clearAll();
    this.syncDocumentMetricsAndUi();
    this.renderSavedDocsUi();
    this.updateSaveStatusLabel(`Salvo localmente às ${formatTimeHm(record.updatedAt)}`);
    this.scheduleLiveAnalysis(0);
    if (announce) {
      this.showBanner({ variant: 'info', message: `Documento aberto: ${record.title}` });
    }
  }

  private async refreshSavedDocumentsList(): Promise<void> {
    try {
      this.savedDocuments = await this.docRepo.list();
    } catch {
      this.savedDocuments = [];
    }
    this.renderSavedDocsUi();
  }

  private renderSavedDocsUi(): void {
    const count = this.savedDocuments.length;
    this.els.savedDocsCount.textContent = String(count);
    this.els.savedDocsList.hidden = count === 0;
    this.els.savedDocsEmpty.hidden = count > 0;
    this.els.clearSavedDocsBtn.hidden = count === 0;
    renderSavedDocumentsList(
      this.els.savedDocsList,
      this.savedDocuments,
      this.currentDocId,
      {
        onSelect: (id) => {
          void this.handleSelectSavedDocument(id);
        },
        onDelete: (id) => {
          void this.handleDeleteSavedDocument(id);
        },
      },
      this.doc
    );
  }

  private async handleSelectSavedDocument(id: string): Promise<void> {
    if (this.isRevising || id === this.currentDocId) {
      return;
    }
    if (this.autoSaveEnabled && this.isDirty) {
      await this.persistCurrentDocumentNow();
    }
    const record = await this.docRepo.get(id);
    if (record) {
      this.loadDocumentRecordIntoCanvas(record, true);
    }
  }

  private async handleDeleteSavedDocument(id: string): Promise<void> {
    await this.docRepo.remove(id);
    if (id === this.currentDocId) {
      this.currentDocId = crypto.randomUUID();
      this.currentDocCreatedAt = undefined;
    }
    await this.refreshSavedDocumentsList();
    this.showBanner({ variant: 'info', message: 'Documento removido deste navegador.' });
  }

  private async handleClearAllSavedDocuments(): Promise<void> {
    await this.docRepo.clearAll();
    this.currentDocId = crypto.randomUUID();
    this.currentDocCreatedAt = undefined;
    await this.refreshSavedDocumentsList();
    this.updateSaveStatusLabel(
      this.autoSaveEnabled ? 'Biblioteca limpa (salvamento ativo)' : 'Apenas em memória'
    );
    this.showBanner({ variant: 'info', message: 'Todos os documentos salvos foram apagados.' });
  }

  private async handleAutoSaveToggle(enabled: boolean): Promise<void> {
    this.autoSaveEnabled = enabled;
    await saveEditorAutoSavePreference(enabled);
    if (enabled) {
      this.updateSaveStatusLabel('Salvamento local ativo');
      this.scheduleAutoSave();
      return;
    }
    this.clearAutoSaveTimer();
    this.updateSaveStatusLabel('Apenas em memória');
  }

  private scheduleAutoSave(): void {
    if (!this.autoSaveEnabled) {
      return;
    }
    const plain = readEditorPlainText(this.els.canvas);
    if (plain.trim().length === 0) {
      return;
    }
    this.clearAutoSaveTimer();
    this.updateSaveStatusLabel('Salvando localmente...');
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null;
      void this.persistCurrentDocumentNow();
    }, this.autoSaveDebounceMs);
  }

  private async persistCurrentDocumentNow(): Promise<void> {
    if (!this.autoSaveEnabled) {
      return;
    }
    const plain = readEditorPlainText(this.els.canvas);
    if (plain.trim().length === 0) {
      return;
    }
    const model = extractDocumentModel(this.els.canvas, {
      title: this.els.titleInput.value,
      fontFamily: this.fontFamily,
      fontSizePt: this.fontSizePt,
    });
    const record = buildSavedDocumentRecord(this.currentDocId, model, this.currentDocCreatedAt);
    try {
      await this.docRepo.save(record);
      this.currentDocCreatedAt = record.createdAt;
      this.isDirty = false;
      this.updateSaveStatusLabel(`Salvo localmente às ${formatTimeHm(record.updatedAt)}`);
      await this.refreshSavedDocumentsList();
    } catch {
      this.updateSaveStatusLabel('Não foi possível salvar localmente');
    }
  }

  private updateSaveStatusLabel(label: string): void {
    this.els.saveStatusLabel.textContent = label;
  }

  private toggleDocumentsPanel(): void {
    const nextHidden = !this.els.documentsPanel.hidden;
    this.els.documentsPanel.hidden = nextHidden;
    this.els.toggleDocsPanelBtn.setAttribute('aria-pressed', nextHidden ? 'false' : 'true');
    this.scheduleOverlayRefresh();
  }

  private applyExecCommand(command: string, value?: string): void {
    this.els.canvas.focus();
    this.history.pushSnapshot(this.els.canvas, 'formatação');
    runDocumentCommand(this.doc, command, value);
    this.handleCanvasContentChanged();
    this.syncToolbarPressedStates();
  }

  private applyBlockStyle(tag: string): void {
    const allowed = new Set(['p', 'h1', 'h2', 'h3', 'blockquote']);
    if (!allowed.has(tag)) {
      return;
    }
    this.applyExecCommand('formatBlock', `<${tag.toUpperCase()}>`);
  }

  private handleSafePaste(event: ClipboardEvent): void {
    event.preventDefault();
    const clipboard = event.clipboardData;
    if (!clipboard) {
      return;
    }
    this.history.pushSnapshot(this.els.canvas, 'colagem');
    const html = clipboard.getData('text/html');
    const plain = clipboard.getData('text/plain');

    if (html.trim().length > 0) {
      this.insertFragmentAtSelection(sanitizeHtmlToFragment(html, this.doc));
    } else if (plain.length > 0) {
      this.insertPlainTextAtSelection(plain);
    }
    this.handleCanvasContentChanged();
  }

  private insertFragmentAtSelection(fragment: DocumentFragment): void {
    const sel = this.win.getSelection();
    if (!sel || sel.rangeCount === 0) {
      this.els.canvas.appendChild(fragment);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!this.els.canvas.contains(range.startContainer)) {
      this.els.canvas.appendChild(fragment);
      return;
    }
    range.deleteContents();
    const lastInserted = fragment.lastChild;
    range.insertNode(fragment);
    if (lastInserted) {
      const after = this.doc.createRange();
      after.setStartAfter(lastInserted);
      after.collapse(true);
      sel.removeAllRanges();
      sel.addRange(after);
    }
  }

  private insertPlainTextAtSelection(text: string): void {
    const normalized = text.replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
    const fragment = this.doc.createDocumentFragment();
    for (let i = 0; i < lines.length; i += 1) {
      if (i > 0) {
        fragment.appendChild(this.doc.createElement('br'));
      }
      const line = lines[i] ?? '';
      if (line.length > 0) {
        fragment.appendChild(this.doc.createTextNode(line));
      }
    }
    this.insertFragmentAtSelection(fragment);
  }

  private async handleNewDocument(): Promise<void> {
    if (this.isRevising) {
      return;
    }
    if (this.autoSaveEnabled && this.isDirty) {
      await this.persistCurrentDocumentNow();
    }
    const current = readEditorPlainText(this.els.canvas);
    if (current.trim().length > 0) {
      this.history.pushSnapshot(this.els.canvas, 'novo documento');
    }
    this.currentDocId = crypto.randomUUID();
    this.currentDocCreatedAt = undefined;
    populateCanvasFromPlainText(this.els.canvas, '', this.doc);
    this.els.titleInput.value = DEFAULT_DOCUMENT_TITLE;
    this.doc.title = 'Plain Text — Editor de Texto PT-BR';
    this.isDirty = false;
    this.els.undoRevisionBtn.hidden = true;
    this.clearHighlightsAndIssues();
    this.syncDocumentMetricsAndUi();
    this.renderSavedDocsUi();
    this.els.canvas.focus();
    this.showBanner({
      variant: 'info',
      message: 'Novo documento iniciado.',
      showUndo: this.history.canUndo(),
    });
  }

  private async handleImportFile(): Promise<void> {
    const file = this.els.importFileInput.files?.[0];
    this.els.importFileInput.value = '';
    if (!file) {
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      this.showBanner({
        variant: 'error',
        message: 'Arquivo acima de 2 MB. Selecione um arquivo de texto menor.',
      });
      return;
    }
    try {
      const content = await file.text();
      this.history.pushSnapshot(this.els.canvas, 'importação');
      this.currentDocId = crypto.randomUUID();
      this.currentDocCreatedAt = undefined;
      populateCanvasFromPlainText(this.els.canvas, content, this.doc);
      this.els.titleInput.value = deriveTitleFromFilename(file.name);
      this.doc.title = `${this.els.titleInput.value} — Plain Text`;
      this.handleCanvasContentChanged(true);
      this.showBanner({ variant: 'success', message: `Arquivo "${file.name}" carregado.` });
    } catch {
      this.showBanner({ variant: 'error', message: 'Não foi possível ler o arquivo selecionado.' });
    }
  }

  private handleUndoAction(): void {
    if (this.isRevising) {
      return;
    }
    if (this.history.canUndo()) {
      this.history.undo(this.els.canvas);
      this.els.undoRevisionBtn.hidden = true;
      this.handleCanvasContentChanged();
      return;
    }
    this.els.canvas.focus();
    runDocumentCommand(this.doc, 'undo');
    this.handleCanvasContentChanged();
  }

  private handleRedoAction(): void {
    if (this.isRevising) {
      return;
    }
    if (this.history.canRedo()) {
      this.history.redo(this.els.canvas);
      this.handleCanvasContentChanged();
      return;
    }
    this.els.canvas.focus();
    runDocumentCommand(this.doc, 'redo');
    this.handleCanvasContentChanged();
  }

  private handleCanvasContentChanged(markDirty = true): void {
    ensureInitialParagraph(this.els.canvas, this.doc);
    this.contentVersion += 1;
    if (markDirty) {
      this.isDirty = true;
    }
    this.verifiedClean = false;
    this.cachedAiPreview = null;
    this.clearHighlightTimers();
    this.overlay.clearHighlights();
    this.overlay.hideHoverCard();
    this.syncDocumentMetricsAndUi();
    this.scheduleLiveAnalysis(this.spellcheckDebounceMs);
    this.scheduleAutoSave();
  }

  private clearHighlightsAndIssues(): void {
    this.clearHighlightTimers();
    this.currentIssues = [];
    this.cachedAiPreview = null;
    this.verifiedClean = false;
    this.lastAnalyzedRawText = '';
    this.overlay.clearAll();
    this.renderReviewPanel();
  }

  private syncDocumentMetricsAndUi(): void {
    const plain = normalizeComparableText(readEditorPlainText(this.els.canvas));
    const isEmpty = plain.trim().length === 0;
    this.els.canvas.setAttribute('data-empty', isEmpty ? 'true' : 'false');
    this.els.documentStats.textContent = formatStatsSummary(plain);
    this.els.reviseBtn.disabled = this.isRevising || isEmpty;
    this.els.panelReviseAllBtn.disabled = this.isRevising || isEmpty;
    this.els.undoBtn.disabled = this.isRevising;
    this.els.redoBtn.disabled = this.isRevising;
    if (isEmpty) {
      this.currentIssues = [];
      this.verifiedClean = false;
      this.overlay.clearAll();
      this.renderReviewPanel();
    }
  }

  private scheduleLiveAnalysis(delayMs: number): void {
    this.clearAnalysisTimers();
    this.spellcheckAbortController?.abort();
    const version = this.contentVersion;
    const rawText = readEditorPlainText(this.els.canvas);
    const prepared = prepareTextForAnalysis(rawText);
    if (prepared.analysisText.trim().length === 0 || !this.realtimeSpellcheckEnabled) {
      this.clearHighlightsAndIssues();
      return;
    }

    const scSeq = ++this.spellcheckSeq;
    this.spellcheckTimer = setTimeout(() => {
      this.spellcheckTimer = null;
      void this.runOfflineSpellcheck(version, scSeq);
    }, delayMs);

    if (this.canRunLiveAiPreview(prepared.analysisText)) {
      const aiSeq = ++this.aiPreviewSeq;
      this.aiPreviewTimer = setTimeout(() => {
        this.aiPreviewTimer = null;
        void this.runLiveAiPreview(version, aiSeq);
      }, this.aiPreviewDebounceMs);
    } else {
      this.renderReviewPanel();
    }
  }

  private canRunLiveAiPreview(analysisText: string): boolean {
    return (
      this.realtimeSpellcheckEnabled &&
      this.realtimeAiPreviewEnabled &&
      this.hasConsentForActiveProvider &&
      analysisText.trim().length >= REALTIME_AI_PREVIEW_MIN_CHARS &&
      analysisText.length <= EDITOR_AI_PREVIEW_MAX_CHARS
    );
  }

  private async runOfflineSpellcheck(version: number, seq: number): Promise<void> {
    const rawText = readEditorPlainText(this.els.canvas);
    const prepared = prepareTextForAnalysis(rawText);
    const controller = new AbortController();
    this.spellcheckAbortController = controller;
    const issues = await spellcheckUnlimitedText(
      prepared.analysisText,
      this.client,
      controller.signal
    );
    if (
      controller.signal.aborted ||
      seq !== this.spellcheckSeq ||
      version !== this.contentVersion
    ) {
      return;
    }
    const mapped = mapAnalysisSpansToRaw(prepared, issues);
    this.lastAnalyzedRawText = rawText;
    this.currentIssues = mapped;
    this.verifiedClean = false;
    this.overlay.renderIssues(rawText, mapped);
    this.renderReviewPanel();
  }

  private async runLiveAiPreview(version: number, seq: number): Promise<void> {
    const rawText = readEditorPlainText(this.els.canvas);
    const prepared = prepareTextForAnalysis(rawText);
    this.els.proofreadStatusLabel.textContent = 'Analisando com IA...';
    const result = await this.client.previewRevision(prepared.analysisText);
    if (seq !== this.aiPreviewSeq || version !== this.contentVersion) {
      return;
    }
    if (result.source === 'ai') {
      const mapped = mapAnalysisSpansToRaw(prepared, result.issues);
      this.lastAnalyzedRawText = rawText;
      this.currentIssues = mapped;
      this.verifiedClean = mapped.length === 0;
      this.cachedAiPreview =
        result.correctedText !== undefined
          ? { analysisText: prepared.analysisText, correctedText: result.correctedText }
          : null;
      this.overlay.renderIssues(rawText, mapped);
    }
    this.renderReviewPanel();
  }

  private renderReviewPanel(): void {
    const count = this.currentIssues.length;
    this.els.reviewPanel.setAttribute('data-issue-count', String(count));
    this.els.reviseIssueBadge.textContent = count > 99 ? '99+' : String(count);
    this.els.reviseIssueBadge.hidden = count === 0;

    this.updateReviewCountIndicators(count);
    this.updateLargeDocumentNotice();

    const sourceText =
      this.lastAnalyzedRawText.length > 0
        ? this.lastAnalyzedRawText
        : readEditorPlainText(this.els.canvas);

    this.els.reviewIssueList.hidden = count === 0;
    this.els.reviewEmptyState.hidden = count > 0;
    if (count > 0) {
      renderReviewIssuesList(
        this.els.reviewIssueList,
        sourceText,
        this.currentIssues,
        {
          onFocusSpan: (span) => {
            this.focusSpanInCanvas(span);
          },
          onApplySpan: (span) => {
            this.applySinglePanelSuggestion(span);
          },
        },
        this.doc
      );
      return;
    }
    this.els.reviewEmptyState.textContent = this.verifiedClean
      ? 'Nenhum erro encontrado neste texto.'
      : 'Digite ou cole seu texto para ver sugestões e clique em Corrigir texto para revisão completa por IA.';
  }

  private updateReviewCountIndicators(count: number): void {
    if (count > 0) {
      this.els.reviewCountPill.textContent = count === 1 ? '1 ajuste' : `${String(count)} ajustes`;
      this.els.reviewCountPill.setAttribute('data-state', 'issues');
      this.els.proofreadStatusLabel.textContent =
        count === 1 ? '1 ajuste sugerido' : `${String(count)} ajustes sugeridos`;
      return;
    }
    if (this.verifiedClean) {
      this.els.reviewCountPill.textContent = 'Sem erros';
      this.els.reviewCountPill.setAttribute('data-state', 'clean');
      this.els.proofreadStatusLabel.textContent = 'Texto sem erros';
      return;
    }
    this.els.reviewCountPill.textContent = '0 ajustes';
    this.els.reviewCountPill.removeAttribute('data-state');
    this.els.proofreadStatusLabel.textContent = 'Pronto';
  }

  private updateLargeDocumentNotice(): void {
    const currentLen = readEditorPlainText(this.els.canvas).length;
    if (currentLen > EDITOR_AI_PREVIEW_MAX_CHARS) {
      this.els.reviewNotice.hidden = false;
      this.els.reviewNotice.textContent =
        'Texto extenso (> 10.000 caracteres): a ortografia offline segue ativa em tempo real. Clique em "Corrigir texto" para revisar o documento inteiro por IA em blocos.';
      return;
    }
    this.els.reviewNotice.hidden = true;
  }

  private focusSpanInCanvas(span: SpellcheckWordSpan): void {
    const segments = collectEditorTextSegments(this.els.canvas);
    const range = createEditorRangeForSpan(this.els.canvas, segments, span.start, span.end);
    if (!range) {
      return;
    }
    this.els.canvas.focus();
    const sel = this.win.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  private applySinglePanelSuggestion(span: SpellcheckWordSpan): void {
    if (this.isRevising) {
      return;
    }
    this.history.pushSnapshot(this.els.canvas, 'correção pontual');
    if (applySingleIssueFix(this.els.canvas, span)) {
      this.handleCanvasContentChanged();
    }
  }

  private setRevisingLock(locked: boolean): void {
    this.isRevising = locked;
    this.els.canvas.setAttribute('contenteditable', locked ? 'false' : 'true');
    this.els.canvas.setAttribute('data-locked', locked ? 'true' : 'false');
    this.els.reviseBtn.disabled = locked;
    this.els.panelReviseAllBtn.disabled = locked;
    this.els.newDocBtn.disabled = locked;
    this.els.importFileBtn.disabled = locked;
  }

  private updateRevisionProgressBanner(progress: UnlimitedRevisionProgress): void {
    const pct =
      progress.totalBatches > 0
        ? Math.round((progress.completedBatches / progress.totalBatches) * 100)
        : 0;
    const message =
      progress.totalBatches > 1
        ? `Revisando bloco ${String(Math.min(progress.completedBatches + 1, progress.totalBatches))} de ${String(progress.totalBatches)}...`
        : 'Revisando texto com IA...';
    this.showBanner({
      variant: 'loading',
      message,
      progressPercent: pct,
      showCancel: true,
    });
  }

  private tryResolveCachedPreviewText(
    analysisText: string,
    selectionRange: Range | null
  ): string | null {
    if (selectionRange !== null) {
      return null;
    }
    if (this.cachedAiPreview && this.cachedAiPreview.analysisText === analysisText) {
      return this.cachedAiPreview.correctedText;
    }
    return null;
  }

  private async handleReviseRequest(forceFullDocument: boolean): Promise<void> {
    if (this.isRevising) {
      return;
    }
    const selectionRange = forceFullDocument
      ? null
      : extractSelectionInsideCanvas(this.els.canvas, this.win);
    const rawTarget = selectionRange
      ? selectionRange.toString()
      : readEditorPlainText(this.els.canvas);
    const prepared = prepareTextForAnalysis(rawTarget);
    if (prepared.analysisText.trim().length === 0) {
      return;
    }

    this.clearAnalysisTimers();
    this.spellcheckAbortController?.abort();

    const cachedCorrected = this.tryResolveCachedPreviewText(prepared.analysisText, selectionRange);
    if (cachedCorrected !== null) {
      await this.finalizeCorrectedText(rawTarget, prepared.analysisText, cachedCorrected, null);
      return;
    }

    const controller = new AbortController();
    this.activeRevisionController = controller;
    this.setRevisingLock(true);

    try {
      const result = await reviseUnlimitedText(prepared.analysisText, this.client, {
        signal: controller.signal,
        ...(this.batchMaxChars !== undefined ? { batchMaxChars: this.batchMaxChars } : {}),
        onProgress: (progress) => {
          this.updateRevisionProgressBanner(progress);
        },
      });
      await this.handleRevisionOutcome(
        result,
        rawTarget,
        prepared.analysisText,
        selectionRange,
        controller.signal.aborted
      );
    } finally {
      this.activeRevisionController = null;
      this.setRevisingLock(false);
      this.syncDocumentMetricsAndUi();
    }
  }

  private async handleRevisionOutcome(
    result: Awaited<ReturnType<typeof reviseUnlimitedText>>,
    rawTarget: string,
    analysisTarget: string,
    selectionRange: Range | null,
    wasCancelled: boolean
  ): Promise<void> {
    if (wasCancelled) {
      this.showBanner({ variant: 'info', message: 'Revisão cancelada pelo usuário.' });
      return;
    }
    if (!result.ok) {
      const formatted = formatEditorRevisionError(result.error);
      this.showBanner({
        variant: 'error',
        message: formatted.message,
        showOptions: formatted.showOptionsAction,
      });
      return;
    }
    await this.finalizeCorrectedText(
      rawTarget,
      analysisTarget,
      result.value.correctedText,
      selectionRange,
      result.value.correctionCount
    );
  }

  private async finalizeCorrectedText(
    rawTarget: string,
    analysisTarget: string,
    correctedText: string,
    selectionRange: Range | null,
    fallbackCount?: number
  ): Promise<void> {
    const normalizedCorrected = normalizeComparableText(correctedText);
    if (normalizedCorrected === analysisTarget) {
      await this.verifyPostRevisionOfflineIssues(selectionRange === null);
      this.showBanner({ variant: 'success', message: formatCorrectionBanner(0) });
      return;
    }

    this.history.pushSnapshot(this.els.canvas, 'revisão por IA');
    if (selectionRange) {
      applyReplacementToSelectionRange(this.els.canvas, selectionRange, correctedText);
    } else {
      applyTextDiffToEditorCanvas(this.els.canvas, rawTarget, correctedText);
    }

    this.contentVersion += 1;
    this.isDirty = true;
    this.cachedAiPreview = null;
    this.els.undoRevisionBtn.hidden = false;
    this.scheduleAutoSave();

    const appliedCount = this.applyPostRevisionHighlights(
      analysisTarget,
      selectionRange,
      fallbackCount
    );
    await this.verifyPostRevisionOfflineIssues(selectionRange === null);
    this.showBanner({
      variant: 'success',
      message: formatCorrectionBanner(appliedCount),
      showUndo: true,
    });
  }

  private applyPostRevisionHighlights(
    originalAnalysis: string,
    selectionRange: Range | null,
    fallbackCount?: number
  ): number {
    if (selectionRange !== null) {
      this.scheduleLiveAnalysis(0);
      return Math.max(1, fallbackCount ?? 1);
    }
    const updatedRaw = readEditorPlainText(this.els.canvas);
    const updatedPrepared = prepareTextForAnalysis(updatedRaw);
    const correctedSpans = mapAnalysisSpansToRaw(
      updatedPrepared,
      computeCorrectedSpansFromDiff(originalAnalysis, updatedPrepared.analysisText)
    );
    this.overlay.renderHighlights(correctedSpans);
    this.scheduleClearCorrectionHighlights();
    return Math.max(1, correctedSpans.length > 0 ? correctedSpans.length : (fallbackCount ?? 1));
  }

  private async verifyPostRevisionOfflineIssues(isFullDoc: boolean): Promise<void> {
    if (!isFullDoc) {
      return;
    }
    const updatedRaw = readEditorPlainText(this.els.canvas);
    const prepared = prepareTextForAnalysis(updatedRaw);
    const remaining = this.realtimeSpellcheckEnabled
      ? await spellcheckUnlimitedText(prepared.analysisText, this.client)
      : [];
    const mapped = mapAnalysisSpansToRaw(prepared, remaining);
    this.lastAnalyzedRawText = updatedRaw;
    this.currentIssues = mapped;
    this.verifiedClean = mapped.length === 0;
    this.overlay.renderIssues(updatedRaw, mapped);
    this.renderReviewPanel();
  }

  private scheduleClearCorrectionHighlights(): void {
    this.clearHighlightTimers();
    const fadeDelay = Math.max(0, this.highlightDurationMs - 500);
    this.highlightFadeTimer = setTimeout(() => {
      this.highlightFadeTimer = null;
      this.overlay.setHighlightsFading(true);
    }, fadeDelay);
    this.highlightClearTimer = setTimeout(() => {
      this.highlightClearTimer = null;
      this.overlay.clearHighlights();
    }, this.highlightDurationMs);
  }

  private setExportMenuOpen(open: boolean): void {
    this.els.exportMenu.hidden = !open;
    this.els.exportMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  private handleExportFormat(format: ExportFormat): void {
    this.setExportMenuOpen(false);
    const model = extractDocumentModel(this.els.canvas, {
      title: this.els.titleInput.value,
      fontFamily: this.fontFamily,
      fontSizePt: this.fontSizePt,
    });
    const artifact = exportDocument(model, format);
    this.fileAdapter.download(artifact);
    this.isDirty = false;
    this.showBanner({
      variant: 'success',
      message: `Arquivo salvo: ${artifact.filename}`,
    });
  }

  private async handleCopyPlainText(): Promise<void> {
    this.setExportMenuOpen(false);
    const text = readEditorPlainText(this.els.canvas);
    const copied = await this.fileAdapter.copyText(text);
    this.showBanner({
      variant: copied ? 'success' : 'error',
      message: copied
        ? 'Texto copiado para a área de transferência.'
        : 'Não foi possível copiar automaticamente. Use Ctrl+C no editor.',
    });
  }

  private toggleReviewPanel(): void {
    const nextHidden = !this.els.reviewPanel.hidden;
    this.els.reviewPanel.hidden = nextHidden;
    this.els.toggleReviewPanelBtn.setAttribute('aria-pressed', nextHidden ? 'false' : 'true');
    this.scheduleOverlayRefresh();
  }

  private resolveBannerAutoDismissMs(options: BannerOptions): number | null {
    if (options.autoDismissMs !== undefined) {
      return options.autoDismissMs;
    }
    if (options.variant === 'success' || options.variant === 'info') {
      return this.bannerAutoDismissMs;
    }
    return null;
  }

  private showBanner(options: BannerOptions): void {
    this.clearBannerDismissTimer();
    this.bannerAutoDismissPendingMs = null;
    this.els.banner.hidden = false;
    this.els.banner.setAttribute('data-variant', options.variant);
    this.els.bannerText.textContent = options.message;
    this.els.progressBar.hidden = options.progressPercent === undefined;
    if (options.progressPercent !== undefined) {
      this.els.progressBar.value = options.progressPercent;
    }
    this.els.bannerCancelBtn.hidden = options.showCancel !== true;
    this.els.bannerUndoBtn.hidden = options.showUndo !== true;
    this.els.bannerOptionsBtn.hidden = options.showOptions !== true;

    const autoDismissMs = this.resolveBannerAutoDismissMs(options);
    if (autoDismissMs !== null && autoDismissMs > 0) {
      this.scheduleBannerAutoDismiss(autoDismissMs);
    }
    this.scheduleOverlayRefresh();
  }

  private hideBanner(): void {
    this.clearBannerDismissTimer();
    this.bannerAutoDismissPendingMs = null;
    this.els.banner.hidden = true;
    this.scheduleOverlayRefresh();
  }
}

export async function initializeEditorPage(
  options: EditorPageInitOptions = {}
): Promise<() => void> {
  const controller = new EditorController(options);
  await controller.init();
  return () => {
    controller.destroy();
  };
}
