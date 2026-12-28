import type { RevisionError, RevisionErrorCode } from '@/core/errors/app-error';
import { truncateExcerpt } from '@/core/text/correction-describer';
import {
  resolveIssueDisplayDiff,
  SPACE_VISIBLE_SYMBOL,
  type IssueDisplayDiff,
} from '@/core/text/issue-display';
import { COLOR_VISION_THEMES, type ColorVisionProfile } from '@/shared/constants';
import type { SpellcheckWordSpan } from '@/shared/messages';
import type { SavedDocumentRecord } from '@/editor/document-storage';

const MAX_EXCERPT_CHARS = 48;
const MAX_VISIBLE_PANEL_ISSUES = 80;
const DEFAULT_ISSUE_DESC =
  'Este trecho pode divergir das regras de ortografia, pontuação ou concordância do português.';

export interface EditorUiError {
  readonly message: string;
  readonly showOptionsAction: boolean;
}

const EDITOR_ERROR_MESSAGES: Readonly<Record<RevisionErrorCode, EditorUiError>> = {
  CONSENT_REQUIRED: {
    message: 'Aceite o termo de privacidade (LGPD) nas Configurações antes de revisar com IA.',
    showOptionsAction: true,
  },
  API_KEY_MISSING: {
    message: 'Configure sua chave da API Gemini nas Configurações para ativar a revisão por IA.',
    showOptionsAction: true,
  },
  API_KEY_INVALID: {
    message: 'Chave da API Gemini inválida ou recusada. Confira nas Configurações.',
    showOptionsAction: true,
  },
  MODEL_UNAVAILABLE: {
    message: 'Nenhum modelo Gemini disponível para esta chave. Teste a conexão nas Configurações.',
    showOptionsAction: true,
  },
  PROVIDER_DISABLED: {
    message: 'O provedor de IA selecionado está inativo. Selecione o Gemini nas Configurações.',
    showOptionsAction: true,
  },
  SENSITIVE_FIELD_BLOCKED: {
    message: 'Envio bloqueado por política de proteção.',
    showOptionsAction: false,
  },
  SENSITIVE_CONTENT_DETECTED: {
    message:
      'Possível chave de API, chave privada ou número de cartão detectado no texto. Remova o dado sensível antes de enviar para a IA.',
    showOptionsAction: false,
  },
  TEXT_TOO_LONG: {
    message: 'Um bloco de texto excedeu o limite seguro de envio.',
    showOptionsAction: false,
  },
  RATE_LIMITED: {
    message: 'Limite temporário da API atingido. Aguarde alguns segundos e tente novamente.',
    showOptionsAction: false,
  },
  TIMEOUT: {
    message: 'A revisão foi interrompida ou excedeu o tempo limite. Tente novamente.',
    showOptionsAction: false,
  },
  NETWORK_ERROR: {
    message: 'Sem conexão com o serviço de revisão. Verifique sua internet.',
    showOptionsAction: false,
  },
  PROVIDER_UNAVAILABLE: {
    message: 'Serviço de revisão temporariamente indisponível. Tente novamente em instantes.',
    showOptionsAction: false,
  },
  INVALID_MODEL_OUTPUT: {
    message: 'A resposta da IA foi descartada pela validação de segurança.',
    showOptionsAction: false,
  },
  CONCURRENT_EDIT_CONFLICT: {
    message: 'O texto foi alterado durante a revisão.',
    showOptionsAction: false,
  },
  APPLY_FAILED: {
    message: 'Não foi possível aplicar a correção ao trecho selecionado.',
    showOptionsAction: false,
  },
  INVALID_PAYLOAD: {
    message: 'Não foi possível processar o pedido de revisão.',
    showOptionsAction: false,
  },
};

export function formatEditorRevisionError(error: RevisionError): EditorUiError {
  if (error.code === 'RATE_LIMITED' && error.retryAfterMs !== undefined && error.retryAfterMs > 0) {
    const secs = Math.max(1, Math.ceil(error.retryAfterMs / 1_000));
    return {
      message: `Limite temporário da API atingido. Tente novamente em ${String(secs)} s.`,
      showOptionsAction: false,
    };
  }
  return EDITOR_ERROR_MESSAGES[error.code];
}

export function applyColorVisionThemeVars(root: HTMLElement, profile: ColorVisionProfile): void {
  const theme = COLOR_VISION_THEMES[profile];
  root.style.setProperty('--pt-error-underline', theme.underlineColor);
  root.style.setProperty('--pt-error-style', theme.pattern === 'dashed' ? 'dashed' : 'solid');
  root.style.setProperty('--pt-highlight-bg', theme.highlightBg);
  root.style.setProperty('--pt-highlight-border', theme.highlightBorder);
  root.style.setProperty('--pt-badge-bg', theme.badgeBg);
  root.style.setProperty('--pt-badge-text', theme.badgeText);
  root.style.setProperty('--pt-clean-bg', theme.cleanSurfaceBg);
  root.style.setProperty('--pt-clean-border', theme.cleanBorder);
  root.style.setProperty('--pt-clean-text', theme.cleanIconColor);
  root.setAttribute('data-color-profile', profile);
}

export function runDocumentCommand(doc: Document, command: string, value?: string): boolean {
  const execFn: unknown = Reflect.get(doc, 'execCommand');
  if (typeof execFn !== 'function') {
    return false;
  }
  try {
    const args: unknown[] = value !== undefined ? [command, false, value] : [command, false];
    return Reflect.apply(execFn, doc, args) === true;
  } catch {
    return false;
  }
}

export function queryDocumentCommandState(doc: Document, command: string): boolean {
  const queryFn: unknown = Reflect.get(doc, 'queryCommandState');
  if (typeof queryFn !== 'function') {
    return false;
  }
  try {
    return Reflect.apply(queryFn, doc, [command]) === true;
  } catch {
    return false;
  }
}

export function queryDocumentCommandValue(doc: Document, command: string): string {
  const queryFn: unknown = Reflect.get(doc, 'queryCommandValue');
  if (typeof queryFn !== 'function') {
    return '';
  }
  try {
    const raw: unknown = Reflect.apply(queryFn, doc, [command]);
    return typeof raw === 'string' ? raw : '';
  } catch {
    return '';
  }
}

export interface ReviewIssueCardHandlers {
  readonly onFocusSpan: (span: SpellcheckWordSpan) => void;
  readonly onApplySpan: (span: SpellcheckWordSpan) => void;
}

export function appendVisualizedDiffText(
  container: HTMLElement,
  text: string,
  highlightSpaces: boolean,
  wsClassName: string,
  doc: Document
): void {
  if (!highlightSpaces || !text.includes(SPACE_VISIBLE_SYMBOL)) {
    container.textContent = text;
    return;
  }
  const parts = text.split(SPACE_VISIBLE_SYMBOL);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? '';
    if (part.length > 0) {
      container.appendChild(doc.createTextNode(part));
    }
    if (i < parts.length - 1) {
      const ws = doc.createElement('span');
      ws.className = wsClassName;
      ws.title = 'espaço';
      ws.textContent = SPACE_VISIBLE_SYMBOL;
      container.appendChild(ws);
    }
  }
}

function createIssueDiffHeader(display: IssueDisplayDiff, doc: Document): HTMLDivElement {
  const diffRow = doc.createElement('div');
  diffRow.className = 'review-issue-diff';

  const orig = doc.createElement('span');
  orig.className = 'review-issue-original';
  appendVisualizedDiffText(
    orig,
    truncateExcerpt(display.original, MAX_EXCERPT_CHARS),
    display.highlightSpaces,
    'review-issue-ws',
    doc
  );
  diffRow.appendChild(orig);

  if (display.suggestion !== undefined && display.suggestion !== display.original) {
    const arrow = doc.createElement('span');
    arrow.className = 'review-issue-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    diffRow.appendChild(arrow);

    const sugg = doc.createElement('span');
    sugg.className = 'review-issue-suggestion';
    const suggText =
      display.suggestion.trim().length === 0
        ? '(remover)'
        : truncateExcerpt(display.suggestion, MAX_EXCERPT_CHARS);
    appendVisualizedDiffText(sugg, suggText, display.highlightSpaces, 'review-issue-ws', doc);
    diffRow.appendChild(sugg);
  }

  return diffRow;
}

function createSingleReviewIssueItem(
  sourceText: string,
  span: SpellcheckWordSpan,
  handlers: ReviewIssueCardHandlers,
  doc: Document
): HTMLLIElement {
  const li = doc.createElement('li');
  li.className = 'review-issue-item';

  const display = resolveIssueDisplayDiff(sourceText, span.start, span.end, span.suggestion);
  if (display.original.trim().length > 0) {
    li.appendChild(createIssueDiffHeader(display, doc));
  }

  const desc = doc.createElement('p');
  desc.className = 'review-issue-desc';
  desc.textContent = span.description ?? DEFAULT_ISSUE_DESC;
  li.appendChild(desc);

  const actions = doc.createElement('div');
  actions.className = 'review-issue-actions';

  const locateBtn = doc.createElement('button');
  locateBtn.type = 'button';
  locateBtn.className = 'btn-link';
  locateBtn.textContent = 'Localizar';
  locateBtn.addEventListener('click', () => {
    handlers.onFocusSpan(span);
  });
  actions.appendChild(locateBtn);

  if (span.suggestion !== undefined) {
    const applyBtn = doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn-mini';
    applyBtn.textContent = 'Aplicar';
    applyBtn.setAttribute('data-action', 'apply-single-issue');
    applyBtn.addEventListener('click', () => {
      handlers.onApplySpan(span);
    });
    actions.appendChild(applyBtn);
  }

  li.appendChild(actions);
  return li;
}

export function renderReviewIssuesList(
  listEl: HTMLUListElement,
  sourceText: string,
  issues: readonly SpellcheckWordSpan[],
  handlers: ReviewIssueCardHandlers,
  doc: Document = document
): void {
  const visible = issues.slice(0, MAX_VISIBLE_PANEL_ISSUES);
  const nodes: HTMLLIElement[] = visible.map((span) =>
    createSingleReviewIssueItem(sourceText, span, handlers, doc)
  );

  const hidden = issues.length - visible.length;
  if (hidden > 0) {
    const more = doc.createElement('li');
    more.className = 'review-issue-more';
    more.textContent =
      hidden === 1
        ? '+ 1 outro ajuste no documento'
        : `+ ${String(hidden)} outros ajustes no documento`;
    nodes.push(more);
  }

  listEl.replaceChildren(...nodes);
}

export interface SavedDocsListHandlers {
  readonly onSelect: (id: string) => void;
  readonly onDelete: (id: string) => void;
}

function formatSavedTimestamp(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month} ${hours}:${minutes}`;
}

function createSavedDocOpenButton(
  record: SavedDocumentRecord,
  onSelect: (id: string) => void,
  doc: Document
): HTMLButtonElement {
  const openBtn = doc.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'doc-item-open';
  openBtn.setAttribute('data-action', 'open-saved-doc');

  const titleEl = doc.createElement('strong');
  titleEl.className = 'doc-item-title';
  titleEl.textContent = record.title;
  openBtn.appendChild(titleEl);

  if (record.preview.length > 0) {
    const previewEl = doc.createElement('span');
    previewEl.className = 'doc-item-preview';
    previewEl.textContent = record.preview;
    openBtn.appendChild(previewEl);
  }

  const metaEl = doc.createElement('span');
  metaEl.className = 'doc-item-meta';
  const wordsLabel = record.wordCount === 1 ? '1 palavra' : `${String(record.wordCount)} palavras`;
  metaEl.textContent = `${wordsLabel} • ${formatSavedTimestamp(record.updatedAt)}`;
  openBtn.appendChild(metaEl);

  openBtn.addEventListener('click', () => {
    onSelect(record.id);
  });
  return openBtn;
}

function createSavedDocListItem(
  record: SavedDocumentRecord,
  isActive: boolean,
  handlers: SavedDocsListHandlers,
  doc: Document
): HTMLLIElement {
  const li = doc.createElement('li');
  li.className = isActive ? 'doc-item doc-item--active' : 'doc-item';
  li.setAttribute('data-doc-id', record.id);

  const deleteBtn = doc.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'doc-item-delete';
  deleteBtn.setAttribute('data-action', 'delete-saved-doc');
  deleteBtn.setAttribute('aria-label', `Excluir documento ${record.title}`);
  deleteBtn.title = 'Excluir documento';
  deleteBtn.textContent = '×';
  deleteBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    handlers.onDelete(record.id);
  });

  li.appendChild(createSavedDocOpenButton(record, handlers.onSelect, doc));
  li.appendChild(deleteBtn);
  return li;
}

export function renderSavedDocumentsList(
  listEl: HTMLUListElement,
  records: readonly SavedDocumentRecord[],
  activeId: string,
  handlers: SavedDocsListHandlers,
  doc: Document = document
): void {
  const nodes = records.map((rec) =>
    createSavedDocListItem(rec, rec.id === activeId, handlers, doc)
  );
  listEl.replaceChildren(...nodes);
}
