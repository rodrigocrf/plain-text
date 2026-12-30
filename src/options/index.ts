import {
  COLOR_VISION_THEMES,
  CORRECTION_SHORTCUT_SPECS,
  PROTOCOL_VERSION,
  THEME_MODE_LABELS,
  type ColorVisionProfile,
  type CorrectionShortcutId,
  type CustomShortcutBinding,
  type ProviderId,
  type ThemeMode,
} from '@/shared/constants';
import { logSafe } from '@/shared/logger';
import { formatCustomShortcutLabel } from '@/shared/shortcut';
import {
  DEFAULT_EXTENSION_SETTINGS,
  hasActiveConsent,
  isColorVisionProfile,
  isCorrectionShortcutId,
  isThemeMode,
  STORAGE_KEYS,
  type ExtensionSettings,
} from '@/shared/storage-schema';
import { applyThemeToElement, watchSystemThemeChange } from '@/shared/theme';
import {
  addDisabledDomain,
  createChromeOptionsStore,
  removeDisabledDomain,
  withActiveProvider,
  withColorVisionProfile,
  withCorrectionShortcut,
  withCustomCorrectionShortcut,
  withGrantedConsent,
  withRealtimeAiPreview,
  withRealtimeSpellcheck,
  withRevokedConsent,
  withThemeMode,
  type OptionsStore,
} from '@/options/options-store';
import { CustomShortcutRecorder } from '@/options/shortcut-recorder';

export interface OptionsPageInitOptions {
  readonly doc?: Document;
  readonly store?: OptionsStore;
}

const CONNECTION_ERROR_LABELS: Readonly<Record<string, string>> = {
  API_KEY_MISSING: 'Nenhuma chave salva. Cole sua chave do Google AI Studio e tente novamente.',
  API_KEY_INVALID:
    'Chave de API inválida ou recusada pelo Google AI Studio. Confira se copiou a chave completa.',
  MODEL_UNAVAILABLE:
    'Nenhum modelo Gemini compatível foi encontrado para esta chave/projeto no Google AI Studio.',
  PROVIDER_DISABLED: 'Este provedor está inativo no MVP.',
  PROVIDER_UNAVAILABLE:
    'O serviço do Gemini retornou erro temporário. Tente novamente em instantes.',
  RATE_LIMITED: 'Limite temporário da camada gratuita atingido. Tente novamente em instantes.',
  TIMEOUT: 'Tempo limite excedido ao testar a conexão com o Gemini.',
  NETWORK_ERROR:
    'Falha ao comunicar com o serviço. Verifique sua internet ou recarregue esta página de configurações.',
  INVALID_PAYLOAD: 'Erro interno na validação do teste. Recarregue a página e tente novamente.',
};

interface OptionsElements {
  readonly banner: HTMLElement;
  readonly geminiRadio: HTMLInputElement;
  readonly keyStatus: HTMLElement;
  readonly keyForm: HTMLFormElement;
  readonly keyInput: HTMLInputElement;
  readonly testBtn: HTMLButtonElement;
  readonly removeKeyBtn: HTMLButtonElement;
  readonly connectionStatus: HTMLElement;
  readonly geminiConsentStatus: HTMLElement;
  readonly acceptGeminiBtn: HTMLButtonElement;
  readonly revokeGeminiBtn: HTMLButtonElement;
  readonly realtimeSpellcheckToggle: HTMLInputElement;
  readonly realtimeAiPreviewToggle: HTMLInputElement;
  readonly colorVisionSelect: HTMLSelectElement;
  readonly colorVisionDescription: HTMLElement;
  readonly previewWord1: HTMLElement;
  readonly previewWord2: HTMLElement;
  readonly previewHighlight1: HTMLElement;
  readonly previewHighlight2: HTMLElement;
  readonly correctionShortcutSelect: HTMLSelectElement;
  readonly correctionShortcutDescription: HTMLElement;
  readonly customShortcutBox: HTMLElement;
  readonly customShortcutBadge: HTMLElement;
  readonly recordCustomShortcutBtn: HTMLButtonElement;
  readonly cancelCustomShortcutBtn: HTMLButtonElement;
  readonly clearCustomShortcutBtn: HTMLButtonElement;
  readonly customShortcutFeedback: HTMLElement;
  readonly domainForm: HTMLFormElement;
  readonly domainInput: HTMLInputElement;
  readonly domainList: HTMLUListElement;
  readonly domainEmpty: HTMLElement;
  readonly themeButtons: readonly HTMLButtonElement[];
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
    keyStatus: getEl(doc, 'gemini-key-status', HTMLElement),
    keyForm: getEl(doc, 'gemini-key-form', HTMLFormElement),
    keyInput: getEl(doc, 'gemini-api-key', HTMLInputElement),
    testBtn: getEl(doc, 'test-connection-btn', HTMLButtonElement),
    removeKeyBtn: getEl(doc, 'remove-key-btn', HTMLButtonElement),
    connectionStatus: getEl(doc, 'connection-test-status', HTMLElement),
    geminiConsentStatus: getEl(doc, 'consent-status-gemini', HTMLElement),
    acceptGeminiBtn: getEl(doc, 'accept-consent-gemini', HTMLButtonElement),
    revokeGeminiBtn: getEl(doc, 'revoke-consent-gemini', HTMLButtonElement),
    realtimeSpellcheckToggle: getEl(doc, 'realtime-spellcheck-toggle', HTMLInputElement),
    realtimeAiPreviewToggle: getEl(doc, 'realtime-ai-preview-toggle', HTMLInputElement),
    colorVisionSelect: getEl(doc, 'color-vision-select', HTMLSelectElement),
    colorVisionDescription: getEl(doc, 'color-vision-description', HTMLElement),
    previewWord1: getEl(doc, 'underline-preview-word-1', HTMLElement),
    previewWord2: getEl(doc, 'underline-preview-word-2', HTMLElement),
    previewHighlight1: getEl(doc, 'highlight-preview-word-1', HTMLElement),
    previewHighlight2: getEl(doc, 'highlight-preview-word-2', HTMLElement),
    correctionShortcutSelect: getEl(doc, 'correction-shortcut-select', HTMLSelectElement),
    correctionShortcutDescription: getEl(doc, 'correction-shortcut-description', HTMLElement),
    customShortcutBox: getEl(doc, 'custom-shortcut-box', HTMLElement),
    customShortcutBadge: getEl(doc, 'custom-shortcut-badge', HTMLElement),
    recordCustomShortcutBtn: getEl(doc, 'record-custom-shortcut-btn', HTMLButtonElement),
    cancelCustomShortcutBtn: getEl(doc, 'cancel-custom-shortcut-btn', HTMLButtonElement),
    clearCustomShortcutBtn: getEl(doc, 'clear-custom-shortcut-btn', HTMLButtonElement),
    customShortcutFeedback: getEl(doc, 'custom-shortcut-feedback', HTMLElement),
    domainForm: getEl(doc, 'disabled-domain-form', HTMLFormElement),
    domainInput: getEl(doc, 'disabled-domain-input', HTMLInputElement),
    domainList: getEl(doc, 'disabled-domains-list', HTMLUListElement),
    domainEmpty: getEl(doc, 'disabled-domains-empty', HTMLElement),
    themeButtons: Array.from(doc.querySelectorAll('[data-theme-option]')).filter(
      (node): node is HTMLButtonElement => node instanceof HTMLButtonElement
    ),
  };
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
  private readonly shortcutRecorder: CustomShortcutRecorder;
  private settings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS;
  private hasGeminiKey = false;
  private resolvedGeminiModel: string | null = null;

  constructor(doc: Document, store: OptionsStore) {
    this.doc = doc;
    this.store = store;
    this.els = queryOptionsElements(doc);
    this.shortcutRecorder = new CustomShortcutRecorder(
      doc.defaultView ?? window,
      {
        captureBox: this.els.customShortcutBox,
        recordButton: this.els.recordCustomShortcutBtn,
        cancelButton: this.els.cancelCustomShortcutBtn,
      },
      {
        onCaptured: (binding) => {
          void this.handleCustomShortcutCaptured(binding);
        },
        onFeedback: (message, variant) => {
          this.showCustomShortcutFeedback(message, variant);
        },
        onRecordingChange: (recording) => {
          this.syncRecorderUi(recording);
        },
      }
    );
  }

  public async init(): Promise<void> {
    this.bindEvents();
    this.bindThemeSync();
    applyThemeToElement(this.doc.documentElement, this.settings.themeMode, this.doc.defaultView);
    try {
      const loaded = await this.store.loadState();
      this.settings = loaded.settings;
      this.hasGeminiKey = loaded.hasGeminiKey;
      this.resolvedGeminiModel = loaded.resolvedGeminiModel;
      this.render();
    } catch {
      logSafe('error', { event: 'options_load_failed' });
      this.showStatus('Não foi possível carregar as configurações locais.', 'error');
    }
  }

  private bindThemeSync(): void {
    watchSystemThemeChange(this.doc.defaultView, () => {
      applyThemeToElement(this.doc.documentElement, this.settings.themeMode, this.doc.defaultView);
    });
    getChromeStorageOnChanged()?.addListener((changes, areaName) => {
      if (areaName !== 'local' || !(STORAGE_KEYS.settings in changes)) {
        return;
      }
      void this.store.loadState().then((loaded) => {
        this.settings = loaded.settings;
        this.renderThemeControls();
      });
    });
  }

  private bindThemeButtons(): void {
    for (const btn of this.els.themeButtons) {
      btn.addEventListener('click', () => {
        const option = btn.getAttribute('data-theme-option');
        if (isThemeMode(option)) {
          void this.handleThemeModeChange(option);
        }
      });
    }
  }

  private bindEditorButton(): void {
    const openEditorBtn = this.doc.getElementById('open-editor-from-options-btn');
    if (openEditorBtn instanceof HTMLButtonElement) {
      openEditorBtn.addEventListener('click', () => {
        void this.handleOpenStandaloneEditor();
      });
    }
  }

  private bindEvents(): void {
    this.bindEditorButton();
    this.bindThemeButtons();
    this.els.geminiRadio.addEventListener('change', () => {
      void this.handleProviderChange('gemini');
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
    this.els.acceptGeminiBtn.addEventListener('click', () => {
      void this.handleConsentChange('gemini', true);
    });
    this.els.revokeGeminiBtn.addEventListener('click', () => {
      void this.handleConsentChange('gemini', false);
    });
    this.bindAccessibilityAndShortcutEvents();
    this.els.domainForm.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.handleAddDomain();
    });
  }

  private bindAccessibilityAndShortcutEvents(): void {
    this.els.realtimeSpellcheckToggle.addEventListener('change', () => {
      void this.handleRealtimeToggle(this.els.realtimeSpellcheckToggle.checked);
    });
    this.els.realtimeAiPreviewToggle.addEventListener('change', () => {
      void this.handleRealtimeAiPreviewToggle(this.els.realtimeAiPreviewToggle.checked);
    });
    this.els.colorVisionSelect.addEventListener('change', () => {
      const value = this.els.colorVisionSelect.value;
      if (isColorVisionProfile(value)) {
        void this.handleColorVisionChange(value);
      }
    });
    this.els.correctionShortcutSelect.addEventListener('change', () => {
      const value = this.els.correctionShortcutSelect.value;
      if (isCorrectionShortcutId(value)) {
        void this.handleCorrectionShortcutChange(value);
      }
    });
    this.bindCustomShortcutButtons();
  }

  private bindCustomShortcutButtons(): void {
    this.els.recordCustomShortcutBtn.addEventListener('click', () => {
      if (this.shortcutRecorder.isRecording()) {
        this.shortcutRecorder.stop('Gravação cancelada.');
        return;
      }
      this.shortcutRecorder.start();
    });
    this.els.cancelCustomShortcutBtn.addEventListener('click', () => {
      this.shortcutRecorder.stop('Gravação cancelada.');
    });
    this.els.clearCustomShortcutBtn.addEventListener('click', () => {
      this.shortcutRecorder.stop();
      void this.handleClearCustomShortcut();
    });
  }

  private render(): void {
    this.els.geminiRadio.checked = this.settings.activeProvider === 'gemini';

    if (this.hasGeminiKey) {
      const modelSuffix = this.resolvedGeminiModel
        ? ` (modelo ativo: ${this.resolvedGeminiModel})`
        : '';
      this.els.keyStatus.textContent = `Chave configurada em chrome.storage.local${modelSuffix}`;
    } else {
      this.els.keyStatus.textContent = 'Nenhuma chave configurada';
    }
    this.els.removeKeyBtn.disabled = !this.hasGeminiKey;

    updateConsentBadge(
      this.els.geminiConsentStatus,
      this.els.acceptGeminiBtn,
      this.els.revokeGeminiBtn,
      this.settings,
      'gemini'
    );
    this.renderThemeControls();
    this.renderAccessibilityControls();
    this.renderShortcutControls();
    this.renderDisabledDomains();
  }

  private renderThemeControls(): void {
    applyThemeToElement(this.doc.documentElement, this.settings.themeMode, this.doc.defaultView);
    for (const btn of this.els.themeButtons) {
      const option = btn.getAttribute('data-theme-option');
      btn.setAttribute('aria-pressed', option === this.settings.themeMode ? 'true' : 'false');
    }
  }

  private renderShortcutControls(): void {
    this.els.correctionShortcutSelect.value = this.settings.correctionShortcut;
    const custom = this.settings.customCorrectionShortcut;
    const customLabel = custom ? formatCustomShortcutLabel(custom) : null;
    if (this.settings.correctionShortcut === 'custom' && customLabel) {
      this.els.correctionShortcutDescription.textContent = `Atalho personalizado ativo: ${customLabel}. Pressione no campo de texto para corrigir.`;
    } else {
      const spec = CORRECTION_SHORTCUT_SPECS[this.settings.correctionShortcut];
      this.els.correctionShortcutDescription.textContent = spec.description;
    }
    this.els.customShortcutBadge.textContent = customLabel ?? 'Nenhum definido';
    this.els.customShortcutBadge.setAttribute('data-empty', customLabel ? 'false' : 'true');
    this.els.clearCustomShortcutBtn.disabled = custom === null;
  }

  private syncRecorderUi(recording: boolean): void {
    this.els.customShortcutBox.setAttribute('data-recording', recording ? 'true' : 'false');
    this.els.recordCustomShortcutBtn.textContent = recording
      ? 'Aguardando tecla ou botão do mouse...'
      : 'Gravar tecla ou botão do mouse';
    this.els.cancelCustomShortcutBtn.hidden = !recording;
  }

  private showCustomShortcutFeedback(message: string, variant: 'info' | 'error'): void {
    this.els.customShortcutFeedback.hidden = false;
    this.els.customShortcutFeedback.setAttribute('data-variant', variant);
    this.els.customShortcutFeedback.textContent = message;
  }

  private renderAccessibilityControls(): void {
    this.els.realtimeSpellcheckToggle.checked = this.settings.realtimeSpellcheckEnabled;
    this.els.realtimeAiPreviewToggle.checked = this.settings.realtimeAiPreviewEnabled;
    this.els.realtimeAiPreviewToggle.disabled = !this.settings.realtimeSpellcheckEnabled;
    this.els.colorVisionSelect.value = this.settings.colorVisionProfile;
    this.els.colorVisionSelect.disabled = !this.settings.realtimeSpellcheckEnabled;

    const theme = COLOR_VISION_THEMES[this.settings.colorVisionProfile];
    this.els.colorVisionDescription.textContent = theme.description;

    const underlineStyle = theme.pattern === 'dashed' ? 'dashed' : 'solid';
    for (const el of [this.els.previewWord1, this.els.previewWord2]) {
      el.style.textDecorationStyle = underlineStyle;
      el.style.textDecorationColor = theme.underlineColor;
      el.setAttribute('data-color-profile', theme.profile);
    }
    for (const el of [this.els.previewHighlight1, this.els.previewHighlight2]) {
      el.style.backgroundColor = theme.highlightBg;
      el.style.border = theme.pattern === 'dashed' ? `1.5px solid ${theme.highlightBorder}` : '';
      el.style.borderBottom = `1.5px solid ${theme.highlightBorder}`;
      el.setAttribute('data-color-profile', theme.profile);
    }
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

  private async handleOpenStandaloneEditor(): Promise<void> {
    try {
      await chrome.runtime.sendMessage({
        type: 'OPEN_EDITOR',
        protocolVersion: PROTOCOL_VERSION,
        requestId: crypto.randomUUID(),
      });
    } catch {
      logSafe('warn', { event: 'options_open_editor_failed' });
    }
  }

  private async handleProviderChange(providerId: ProviderId): Promise<void> {
    const next = withActiveProvider(this.settings, providerId);
    await this.persistSettings(next, 'Provedor principal atualizado.');
  }

  private async handleSaveGeminiKey(): Promise<void> {
    const saved = await this.store.saveGeminiApiKey(this.els.keyInput.value);
    if (!saved) {
      this.showConnectionFeedback('Informe uma chave de API válida antes de salvar.', 'error');
      this.showStatus('Informe uma chave de API válida antes de salvar.', 'error');
      return;
    }
    this.els.keyInput.value = '';
    this.hasGeminiKey = true;
    this.resolvedGeminiModel = null;
    this.render();
    this.showConnectionFeedback(
      'Chave salva localmente em chrome.storage.local. Clique em "Testar conexão" para validar.',
      'success'
    );
    this.showStatus('Chave salva localmente em chrome.storage.local.', 'success');
  }

  private async handleRemoveGeminiKey(): Promise<void> {
    await this.store.clearGeminiApiKey();
    this.els.keyInput.value = '';
    this.hasGeminiKey = false;
    this.resolvedGeminiModel = null;
    this.render();
    this.showConnectionFeedback('Chave removida do armazenamento local.', 'success');
    this.showStatus('Chave removida do armazenamento local.', 'success');
  }

  private async savePendingTypedKeyIfAny(): Promise<boolean> {
    const pendingKey = this.els.keyInput.value.trim();
    if (pendingKey.length === 0) {
      return true;
    }
    const saved = await this.store.saveGeminiApiKey(pendingKey);
    if (!saved) {
      this.showConnectionFeedback('A chave digitada é inválida.', 'error');
      return false;
    }
    this.els.keyInput.value = '';
    this.hasGeminiKey = true;
    this.resolvedGeminiModel = null;
    this.render();
    return true;
  }

  private async handleTestConnection(): Promise<void> {
    const savedOk = await this.savePendingTypedKeyIfAny();
    if (!savedOk) {
      return;
    }

    this.setTestingUiState(true);
    try {
      const res = await this.store.testProviderConnection(this.settings.activeProvider);
      if (res.ok) {
        this.resolvedGeminiModel = res.modelId ?? this.resolvedGeminiModel;
        this.render();
        const modelInfo = res.modelId ? ` Modelo ativo: ${res.modelId}.` : '';
        const msg = `Conexão validada com sucesso!${modelInfo}`;
        this.showConnectionFeedback(msg, 'success');
        this.showStatus(msg, 'success');
        return;
      }
      const message =
        CONNECTION_ERROR_LABELS[res.errorCode] ?? 'Não foi possível validar a conexão.';
      this.showConnectionFeedback(message, 'error');
      this.showStatus(message, 'error');
    } finally {
      this.setTestingUiState(false);
    }
  }

  private setTestingUiState(testing: boolean): void {
    this.els.testBtn.disabled = testing;
    this.els.testBtn.setAttribute('aria-busy', testing ? 'true' : 'false');
    this.els.testBtn.textContent = testing ? 'Testando...' : 'Testar conexão';
    if (testing) {
      this.showConnectionFeedback('Testando conexão com a Gemini API...', 'loading');
    }
  }

  private async handleConsentChange(providerId: ProviderId, accept: boolean): Promise<void> {
    const next = accept
      ? withGrantedConsent(this.settings, providerId)
      : withRevokedConsent(this.settings, providerId);
    const message = accept
      ? 'Consentimento registrado para Gemini.'
      : 'Consentimento revogado para Gemini.';
    await this.persistSettings(next, message);
  }

  private async handleRealtimeToggle(enabled: boolean): Promise<void> {
    const next = withRealtimeSpellcheck(this.settings, enabled);
    const message = enabled
      ? 'Sublinhado em tempo real ativado.'
      : 'Sublinhado em tempo real desativado.';
    await this.persistSettings(next, message);
  }

  private async handleRealtimeAiPreviewToggle(enabled: boolean): Promise<void> {
    const next = withRealtimeAiPreview(this.settings, enabled);
    const message = enabled
      ? 'Pré-análise completa por IA ao pausar digitação ativada.'
      : 'Pré-análise por IA desativada (sublinhado somente offline).';
    await this.persistSettings(next, message);
  }

  private async handleColorVisionChange(profile: ColorVisionProfile): Promise<void> {
    const next = withColorVisionProfile(this.settings, profile);
    const theme = COLOR_VISION_THEMES[profile];
    await this.persistSettings(next, `Modo de cor atualizado: ${theme.label}.`);
  }

  private async handleThemeModeChange(mode: ThemeMode): Promise<void> {
    const next = withThemeMode(this.settings, mode);
    await this.persistSettings(next, `Aparência atualizada: ${THEME_MODE_LABELS[mode]}.`);
  }

  private async handleCorrectionShortcutChange(shortcut: CorrectionShortcutId): Promise<void> {
    if (shortcut === 'custom' && this.settings.customCorrectionShortcut === null) {
      const next = withCorrectionShortcut(this.settings, 'custom');
      await this.persistSettings(
        next,
        'Modo personalizado selecionado. Grave abaixo a tecla ou botão do mouse desejado.'
      );
      this.shortcutRecorder.start();
      return;
    }
    this.shortcutRecorder.stop();
    const next = withCorrectionShortcut(this.settings, shortcut);
    const label =
      shortcut === 'custom' && next.customCorrectionShortcut
        ? `Personalizado (${formatCustomShortcutLabel(next.customCorrectionShortcut)})`
        : CORRECTION_SHORTCUT_SPECS[shortcut].label;
    await this.persistSettings(next, `Atalho de correção atualizado: ${label}.`);
  }

  private async handleCustomShortcutCaptured(binding: CustomShortcutBinding): Promise<void> {
    const next = withCustomCorrectionShortcut(this.settings, binding);
    const label = formatCustomShortcutLabel(binding);
    await this.persistSettings(next, `Atalho personalizado definido: ${label}.`);
    this.showCustomShortcutFeedback(`Atalho gravado e ativado: ${label}.`, 'info');
  }

  private async handleClearCustomShortcut(): Promise<void> {
    const next = withCustomCorrectionShortcut(this.settings, null);
    await this.persistSettings(next, 'Atalho personalizado removido.');
    this.showCustomShortcutFeedback('Atalho personalizado removido.', 'info');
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

  private showConnectionFeedback(message: string, variant: 'loading' | 'success' | 'error'): void {
    this.els.connectionStatus.hidden = false;
    this.els.connectionStatus.setAttribute('data-variant', variant);
    this.els.connectionStatus.textContent = message;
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
