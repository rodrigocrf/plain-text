import type { ProviderId } from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import {
  DEFAULT_EXTENSION_SETTINGS,
  hasActiveConsent,
  type ExtensionSettings,
} from '@/shared/storage-schema';
import {
  addDisabledDomain,
  createChromeOptionsStore,
  removeDisabledDomain,
  withActiveProvider,
  withFallbackEnabled,
  withGrantedConsent,
  withRevokedConsent,
  type OptionsStore,
} from '@/options/options-store';

export interface OptionsPageInitOptions {
  readonly doc?: Document;
  readonly store?: OptionsStore;
}

const CONNECTION_ERROR_LABELS: Readonly<Record<string, string>> = {
  API_KEY_MISSING: 'Chave de API ausente ou recusada pelo provedor.',
  PROVIDER_DISABLED: 'Este provedor está inativo no MVP.',
  RATE_LIMITED: 'Limite temporário atingido. Tente novamente em instantes.',
  TIMEOUT: 'Tempo limite excedido ao testar a conexão.',
  NETWORK_ERROR: 'Falha de rede ao contactar o provedor.',
};

interface OptionsElements {
  readonly banner: HTMLElement;
  readonly geminiRadio: HTMLInputElement;
  readonly ltRadio: HTMLInputElement;
  readonly fallbackCheckbox: HTMLInputElement;
  readonly keyStatus: HTMLElement;
  readonly keyForm: HTMLFormElement;
  readonly keyInput: HTMLInputElement;
  readonly testBtn: HTMLButtonElement;
  readonly removeKeyBtn: HTMLButtonElement;
  readonly geminiConsentStatus: HTMLElement;
  readonly ltConsentStatus: HTMLElement;
  readonly acceptGeminiBtn: HTMLButtonElement;
  readonly revokeGeminiBtn: HTMLButtonElement;
  readonly acceptLtBtn: HTMLButtonElement;
  readonly revokeLtBtn: HTMLButtonElement;
  readonly domainForm: HTMLFormElement;
  readonly domainInput: HTMLInputElement;
  readonly domainList: HTMLUListElement;
  readonly domainEmpty: HTMLElement;
}

function getEl<T extends HTMLElement>(doc: Document, id: string, ctor: new () => T): T {
  const el = doc.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Elemento de opções ausente ou inválido: #${id}`);
  }
  return el;
}

function queryOptionsElements(doc: Document): OptionsElements {
  return {
    banner: getEl(doc, 'global-status', HTMLElement),
    geminiRadio: getEl(doc, 'provider-gemini', HTMLInputElement),
    ltRadio: getEl(doc, 'provider-languagetool', HTMLInputElement),
    fallbackCheckbox: getEl(doc, 'fallback-languagetool', HTMLInputElement),
    keyStatus: getEl(doc, 'gemini-key-status', HTMLElement),
    keyForm: getEl(doc, 'gemini-key-form', HTMLFormElement),
    keyInput: getEl(doc, 'gemini-api-key', HTMLInputElement),
    testBtn: getEl(doc, 'test-connection-btn', HTMLButtonElement),
    removeKeyBtn: getEl(doc, 'remove-key-btn', HTMLButtonElement),
    geminiConsentStatus: getEl(doc, 'consent-status-gemini', HTMLElement),
    ltConsentStatus: getEl(doc, 'consent-status-languagetool', HTMLElement),
    acceptGeminiBtn: getEl(doc, 'accept-consent-gemini', HTMLButtonElement),
    revokeGeminiBtn: getEl(doc, 'revoke-consent-gemini', HTMLButtonElement),
    acceptLtBtn: getEl(doc, 'accept-consent-languagetool', HTMLButtonElement),
    revokeLtBtn: getEl(doc, 'revoke-consent-languagetool', HTMLButtonElement),
    domainForm: getEl(doc, 'disabled-domain-form', HTMLFormElement),
    domainInput: getEl(doc, 'disabled-domain-input', HTMLInputElement),
    domainList: getEl(doc, 'disabled-domains-list', HTMLUListElement),
    domainEmpty: getEl(doc, 'disabled-domains-empty', HTMLElement),
  };
}

function updateConsentBadge(
  badgeEl: HTMLElement,
  acceptBtn: HTMLButtonElement,
  revokeBtn: HTMLButtonElement,
  settings: ExtensionSettings,
  providerId: ProviderId
): void {
  const accepted = hasActiveConsent(settings, providerId);
  const record = settings.consents[providerId];
  badgeEl.className = accepted ? 'pill pill--accepted' : 'pill pill--pending';
  badgeEl.textContent = accepted && record ? `Aceito (${record.consentVersion})` : 'Pendente';
  acceptBtn.disabled = accepted;
  revokeBtn.disabled = !accepted;
}

class OptionsController {
  private readonly doc: Document;
  private readonly store: OptionsStore;
  private readonly els: OptionsElements;
  private settings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS;
  private hasGeminiKey = false;

  constructor(doc: Document, store: OptionsStore) {
    this.doc = doc;
    this.store = store;
    this.els = queryOptionsElements(doc);
  }

  public async init(): Promise<void> {
    this.bindEvents();
    try {
      const loaded = await this.store.loadState();
      this.settings = loaded.settings;
      this.hasGeminiKey = loaded.hasGeminiKey;
      this.render();
    } catch {
      logSafe('error', { event: 'options_load_failed' });
      this.showStatus('Não foi possível carregar as configurações locais.', 'error');
    }
  }

  private bindEvents(): void {
    this.els.geminiRadio.addEventListener('change', () => {
      void this.handleProviderChange('gemini');
    });
    this.els.ltRadio.addEventListener('change', () => {
      void this.handleProviderChange('languagetool');
    });
    this.els.fallbackCheckbox.addEventListener('change', () => {
      void this.handleFallbackToggle(this.els.fallbackCheckbox.checked);
    });
    this.els.keyForm.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.handleSaveGeminiKey();
    });
    this.els.testBtn.addEventListener('click', () => {
      void this.handleTestConnection();
    });
    this.els.removeKeyBtn.addEventListener('click', () => {
      void this.handleRemoveGeminiKey();
    });
    this.bindConsentAndDomainEvents();
  }

  private bindConsentAndDomainEvents(): void {
    this.els.acceptGeminiBtn.addEventListener('click', () => {
      void this.handleConsentChange('gemini', true);
    });
    this.els.revokeGeminiBtn.addEventListener('click', () => {
      void this.handleConsentChange('gemini', false);
    });
    this.els.acceptLtBtn.addEventListener('click', () => {
      void this.handleConsentChange('languagetool', true);
    });
    this.els.revokeLtBtn.addEventListener('click', () => {
      void this.handleConsentChange('languagetool', false);
    });
    this.els.domainForm.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.handleAddDomain();
    });
  }

  private render(): void {
    this.els.geminiRadio.checked = this.settings.activeProvider === 'gemini';
    this.els.ltRadio.checked = this.settings.activeProvider === 'languagetool';
    this.els.fallbackCheckbox.checked = this.settings.enableLanguageToolFallback;

    this.els.keyStatus.textContent = this.hasGeminiKey
      ? 'Chave configurada em chrome.storage.local'
      : 'Nenhuma chave configurada';
    this.els.removeKeyBtn.disabled = !this.hasGeminiKey;

    updateConsentBadge(
      this.els.geminiConsentStatus,
      this.els.acceptGeminiBtn,
      this.els.revokeGeminiBtn,
      this.settings,
      'gemini'
    );
    updateConsentBadge(
      this.els.ltConsentStatus,
      this.els.acceptLtBtn,
      this.els.revokeLtBtn,
      this.settings,
      'languagetool'
    );
    this.renderDisabledDomains();
  }

  private renderDisabledDomains(): void {
    const items = this.settings.disabledDomains.map((domain) => {
      const li = this.doc.createElement('li');
      li.className = 'domain-item';

      const label = this.doc.createElement('span');
      label.textContent = domain;

      const btn = this.doc.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-danger';
      btn.textContent = 'Remover';
      btn.addEventListener('click', () => {
        void this.handleRemoveDomain(domain);
      });

      li.appendChild(label);
      li.appendChild(btn);
      return li;
    });

    this.els.domainList.replaceChildren(...items);
    this.els.domainEmpty.hidden = items.length > 0;
  }

  private async persistSettings(next: ExtensionSettings, message: string): Promise<void> {
    await this.store.saveSettings(next);
    this.settings = next;
    this.render();
    this.showStatus(message, 'success');
  }

  private async handleProviderChange(providerId: ProviderId): Promise<void> {
    const next = withActiveProvider(this.settings, providerId);
    await this.persistSettings(next, 'Provedor principal atualizado.');
  }

  private async handleFallbackToggle(enabled: boolean): Promise<void> {
    const next = withFallbackEnabled(this.settings, enabled);
    await this.persistSettings(
      next,
      enabled ? 'Fallback para LanguageTool habilitado.' : 'Fallback automático desabilitado.'
    );
  }

  private async handleSaveGeminiKey(): Promise<void> {
    const saved = await this.store.saveGeminiApiKey(this.els.keyInput.value);
    if (!saved) {
      this.showStatus('Informe uma chave de API válida antes de salvar.', 'error');
      return;
    }
    this.els.keyInput.value = '';
    this.hasGeminiKey = true;
    this.render();
    this.showStatus('Chave salva localmente em chrome.storage.local.', 'success');
  }

  private async handleRemoveGeminiKey(): Promise<void> {
    await this.store.clearGeminiApiKey();
    this.els.keyInput.value = '';
    this.hasGeminiKey = false;
    this.render();
    this.showStatus('Chave removida do armazenamento local.', 'success');
  }

  private async handleTestConnection(): Promise<void> {
    this.els.testBtn.disabled = true;
    this.showStatus('Testando conexão com o provedor selecionado...', 'success');
    try {
      const target = this.settings.activeProvider;
      const res = await this.store.testProviderConnection(target);
      if (res.ok) {
        this.showStatus(`Conexão validada com sucesso (${target}).`, 'success');
        return;
      }
      const message =
        CONNECTION_ERROR_LABELS[res.errorCode] ?? 'Não foi possível validar a conexão.';
      this.showStatus(message, 'error');
    } finally {
      this.els.testBtn.disabled = false;
    }
  }

  private async handleConsentChange(providerId: ProviderId, accept: boolean): Promise<void> {
    const next = accept
      ? withGrantedConsent(this.settings, providerId)
      : withRevokedConsent(this.settings, providerId);
    const label = providerId === 'gemini' ? 'Gemini' : 'LanguageTool';
    const message = accept
      ? `Consentimento registrado para ${label}.`
      : `Consentimento revogado para ${label}.`;
    await this.persistSettings(next, message);
  }

  private async handleAddDomain(): Promise<void> {
    const result = addDisabledDomain(this.settings, this.els.domainInput.value);
    if (!result.added) {
      this.showStatus(result.error ?? 'Domínio inválido.', 'error');
      return;
    }
    this.els.domainInput.value = '';
    await this.persistSettings(result.settings, `Site desativado adicionado: ${result.added}.`);
  }

  private async handleRemoveDomain(domain: string): Promise<void> {
    const next = removeDisabledDomain(this.settings, domain);
    await this.persistSettings(next, `Site removido da lista: ${domain}.`);
  }

  private showStatus(message: string, variant: 'success' | 'error'): void {
    this.els.banner.hidden = false;
    this.els.banner.setAttribute('data-variant', variant);
    this.els.banner.textContent = message;
  }
}

export function initializeOptionsPage(options: OptionsPageInitOptions = {}): Promise<void> {
  const doc = options.doc ?? document;
  const store = options.store ?? createChromeOptionsStore();
  const controller = new OptionsController(doc, store);
  return controller.init();
}
