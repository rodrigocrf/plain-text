import { PROTOCOL_VERSION } from '@/shared/constants';
import { formatShortcutHint } from '@/shared/shortcut';
import {
  hasActiveConsent,
  parseApiKey,
  parseExtensionSettings,
  STORAGE_KEYS,
  type ExtensionSettings,
} from '@/shared/storage-schema';

export interface PopupStatusData {
  readonly settings: ExtensionSettings;
  readonly hasGeminiKey: boolean;
}

export interface PopupActionsAdapter {
  loadStatus(): Promise<PopupStatusData>;
  openEditor(): Promise<void>;
  openOptions(): Promise<void>;
  closePopup(): void;
}

export interface PopupInitOptions {
  readonly doc?: Document;
  readonly adapter?: PopupActionsAdapter;
}

interface PopupElements {
  readonly statusCard: HTMLElement;
  readonly statusTitle: HTMLElement;
  readonly statusDetail: HTMLElement;
  readonly openEditorBtn: HTMLButtonElement;
  readonly openOptionsBtn: HTMLButtonElement;
}

function getEl<T extends HTMLElement>(doc: Document, id: string, ctor: new () => T): T {
  const el = doc.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Elemento do popup ausente: #${id}`);
  }
  return el;
}

function queryPopupElements(doc: Document): PopupElements {
  return {
    statusCard: getEl(doc, 'popup-status-card', HTMLElement),
    statusTitle: getEl(doc, 'popup-status-title', HTMLElement),
    statusDetail: getEl(doc, 'popup-status-detail', HTMLElement),
    openEditorBtn: getEl(doc, 'open-editor-btn', HTMLButtonElement),
    openOptionsBtn: getEl(doc, 'open-options-btn', HTMLButtonElement),
  };
}

function createChromePopupAdapter(win: Window): PopupActionsAdapter {
  return {
    async loadStatus(): Promise<PopupStatusData> {
      const stored = await chrome.storage.local.get([
        STORAGE_KEYS.settings,
        STORAGE_KEYS.geminiApiKey,
      ]);
      return {
        settings: parseExtensionSettings(stored[STORAGE_KEYS.settings]),
        hasGeminiKey: parseApiKey(stored[STORAGE_KEYS.geminiApiKey]) !== null,
      };
    },
    async openEditor(): Promise<void> {
      try {
        await chrome.runtime.sendMessage({
          type: 'OPEN_EDITOR',
          protocolVersion: PROTOCOL_VERSION,
          requestId: crypto.randomUUID(),
        });
      } catch {
        await chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') });
      }
    },
    async openOptions(): Promise<void> {
      await chrome.runtime.openOptionsPage();
    },
    closePopup(): void {
      win.close();
    },
  };
}

function renderPopupStatus(els: PopupElements, data: PopupStatusData): void {
  const hasConsent = hasActiveConsent(data.settings, data.settings.activeProvider);
  const shortcutLabel = formatShortcutHint(
    data.settings.correctionShortcut,
    data.settings.customCorrectionShortcut
  );
  const shortcutInfo = shortcutLabel ? `Atalho em sites: ${shortcutLabel}` : 'Atalho desativado';

  if (data.hasGeminiKey && hasConsent) {
    els.statusCard.setAttribute('data-status', 'ready');
    els.statusTitle.textContent = 'Revisão por IA pronta (Gemini)';
    els.statusDetail.textContent = `${shortcutInfo} • Ortografia offline ativa`;
    return;
  }

  els.statusCard.setAttribute('data-status', 'pending');
  if (!data.hasGeminiKey && !hasConsent) {
    els.statusTitle.textContent = 'Configuração inicial pendente';
    els.statusDetail.textContent =
      'Cadastre sua chave Gemini e aceite o termo LGPD em Configurações.';
    return;
  }
  if (!data.hasGeminiKey) {
    els.statusTitle.textContent = 'Chave da API Gemini ausente';
    els.statusDetail.textContent = 'Adicione sua chave gratuita em Configurações para ativar a IA.';
    return;
  }
  els.statusTitle.textContent = 'Consentimento LGPD pendente';
  els.statusDetail.textContent =
    'Aceite o aviso de privacidade em Configurações para revisar com IA.';
}

export async function initializePopupPage(options: PopupInitOptions = {}): Promise<void> {
  const doc = options.doc ?? document;
  const win = doc.defaultView ?? window;
  const adapter = options.adapter ?? createChromePopupAdapter(win);
  const els = queryPopupElements(doc);

  els.openEditorBtn.addEventListener('click', () => {
    void adapter.openEditor().then(() => {
      adapter.closePopup();
    });
  });

  els.openOptionsBtn.addEventListener('click', () => {
    void adapter.openOptions().then(() => {
      adapter.closePopup();
    });
  });

  try {
    const status = await adapter.loadStatus();
    renderPopupStatus(els, status);
  } catch {
    els.statusCard.setAttribute('data-status', 'pending');
    els.statusTitle.textContent = 'Status indisponível';
    els.statusDetail.textContent = 'Abra Configurações para conferir sua chave e consentimento.';
  }
}
