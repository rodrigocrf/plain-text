// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeOptionsPage } from '@/options/index';
import {
  addDisabledDomain,
  createInMemoryOptionsStore,
  removeDisabledDomain,
  withActiveProvider,
  withColorVisionProfile,
  withGrantedConsent,
  withRealtimeAiPreview,
  withRealtimeSpellcheck,
  withRevokedConsent,
} from '@/options/options-store';
import { COLOR_VISION_THEMES, LGPD_CONSENT_VERSION } from '@/shared/constants';
import { DEFAULT_EXTENSION_SETTINGS, hasActiveConsent } from '@/shared/storage-schema';

function mountOptionsHtml(): void {
  const htmlPath = path.resolve(import.meta.dirname, '../../../src/entrypoints/options/index.html');
  const rawHtml = fs
    .readFileSync(htmlPath, 'utf8')
    .replace(/<link[^>]*>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');
  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml, 'text/html');
  document.body.replaceChildren(...Array.from(parsed.body.childNodes));
}

function getRequiredEl<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Elemento não encontrado: #${id}`);
  }
  return el;
}

describe('options-store e página de opções', () => {
  beforeEach(() => {
    mountOptionsHtml();
  });

  it('valida transições puras de provedor de IA, consentimento LGPD e domínios desativados', () => {
    const blockedStub = withActiveProvider(DEFAULT_EXTENSION_SETTINGS, 'chrome-builtin');
    expect(blockedStub.activeProvider).toBe('gemini');

    const consented = withGrantedConsent(blockedStub, 'gemini', '2026-12-09T12:00:00.000Z');
    expect(hasActiveConsent(consented, 'gemini')).toBe(true);
    expect(consented.consents.gemini?.consentVersion).toBe(LGPD_CONSENT_VERSION);

    const revoked = withRevokedConsent(consented, 'gemini');
    expect(hasActiveConsent(revoked, 'gemini')).toBe(false);

    const badDomain = addDisabledDomain(revoked, 'not a domain!');
    expect(badDomain.added).toBeNull();

    const added = addDisabledDomain(revoked, 'https://Banco.Exemplo.com.br/login');
    expect(added.added).toBe('banco.exemplo.com.br');
    expect(added.settings.disabledDomains).toEqual(['banco.exemplo.com.br']);

    const duplicate = addDisabledDomain(added.settings, 'banco.exemplo.com.br');
    expect(duplicate.added).toBeNull();

    const removed = removeDisabledDomain(added.settings, 'banco.exemplo.com.br');
    expect(removed.disabledDomains).toEqual([]);

    const toggledOff = withRealtimeSpellcheck(removed, false);
    expect(toggledOff.realtimeSpellcheckEnabled).toBe(false);

    const aiPreviewOff = withRealtimeAiPreview(toggledOff, false);
    expect(aiPreviewOff.realtimeAiPreviewEnabled).toBe(false);

    const deuteranopia = withColorVisionProfile(aiPreviewOff, 'deuteranopia');
    expect(deuteranopia.colorVisionProfile).toBe('deuteranopia');
  });

  it('salva chave, exibe feedback visual inline de carregando/sucesso/erro no teste de conexão e remove chave', async () => {
    let callCount = 0;
    const testConnectionSpy = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.resolve({ ok: true as const, modelId: 'gemini-3.5-flash-lite' });
      }
      return Promise.resolve({ ok: false as const, errorCode: 'API_KEY_INVALID' });
    });
    const store = createInMemoryOptionsStore(DEFAULT_EXTENSION_SETTINGS, false, testConnectionSpy);

    await initializeOptionsPage({ doc: document, store });

    const keyStatus = getRequiredEl('gemini-key-status', HTMLElement);
    const keyInput = getRequiredEl('gemini-api-key', HTMLInputElement);
    const testBtn = getRequiredEl('test-connection-btn', HTMLButtonElement);
    const removeBtn = getRequiredEl('remove-key-btn', HTMLButtonElement);
    const inlineStatus = getRequiredEl('connection-test-status', HTMLElement);

    expect(keyStatus.textContent).toContain('Nenhuma chave');
    expect(removeBtn.disabled).toBe(true);

    // Colar chave e clicar direto em "Testar conexão" salva automaticamente e testa
    keyInput.value = 'demo-local-key-value';
    testBtn.click();

    await vi.waitFor(() => {
      expect(inlineStatus.getAttribute('data-variant')).toBe('success');
    });
    expect(inlineStatus.textContent).toContain('gemini-3.5-flash-lite');
    expect(keyStatus.textContent).toContain('gemini-3.5-flash-lite');
    expect(keyInput.value).toBe('');
    expect(testBtn.textContent).toBe('Testar conexão');
    expect(testConnectionSpy).toHaveBeenCalledWith('gemini');

    // Segunda chamada simulando API_KEY_INVALID mostra erro claro inline
    testBtn.click();
    await vi.waitFor(() => {
      expect(inlineStatus.getAttribute('data-variant')).toBe('error');
    });
    expect(inlineStatus.textContent).toContain('inválida');

    removeBtn.click();
    await vi.waitFor(() => {
      expect(keyStatus.textContent).toContain('Nenhuma chave');
    });
  });

  it('exibe aviso obrigatório do Gemini Free Tier e gerencia consentimento e blocklist', async () => {
    const store = createInMemoryOptionsStore(DEFAULT_EXTENSION_SETTINGS, false);
    await initializeOptionsPage({ doc: document, store });

    expect(document.body.textContent).toContain('Unpaid Services');

    const acceptGemini = getRequiredEl('accept-consent-gemini', HTMLButtonElement);
    const revokeGemini = getRequiredEl('revoke-consent-gemini', HTMLButtonElement);
    const geminiPill = getRequiredEl('consent-status-gemini', HTMLElement);

    acceptGemini.click();
    await vi.waitFor(() => {
      expect(geminiPill.textContent).toContain(LGPD_CONSENT_VERSION);
    });
    expect(acceptGemini.disabled).toBe(true);
    expect(revokeGemini.disabled).toBe(false);

    revokeGemini.click();
    await vi.waitFor(() => {
      expect(geminiPill.textContent).toBe('Pendente');
    });

    const domainInput = getRequiredEl('disabled-domain-input', HTMLInputElement);
    const domainForm = getRequiredEl('disabled-domain-form', HTMLFormElement);
    const domainList = getRequiredEl('disabled-domains-list', HTMLUListElement);

    domainInput.value = 'internetbanking.exemplo.com.br';
    domainForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(domainList.children.length).toBe(1);
    });
    expect(domainList.textContent).toContain('internetbanking.exemplo.com.br');

    const removeDomainBtn = domainList.querySelector('button');
    expect(removeDomainBtn).not.toBeNull();
    removeDomainBtn?.click();

    await vi.waitFor(() => {
      expect(domainList.children.length).toBe(0);
    });
  });

  it('alterna verificação em tempo real, pré-análise por IA e modos de daltonismo atualizando pré-visualização de sublinhado reto e marca-texto', async () => {
    const store = createInMemoryOptionsStore(DEFAULT_EXTENSION_SETTINGS, false);
    await initializeOptionsPage({ doc: document, store });

    const toggle = getRequiredEl('realtime-spellcheck-toggle', HTMLInputElement);
    const aiPreviewToggle = getRequiredEl('realtime-ai-preview-toggle', HTMLInputElement);
    const select = getRequiredEl('color-vision-select', HTMLSelectElement);
    const desc = getRequiredEl('color-vision-description', HTMLElement);
    const preview1 = getRequiredEl('underline-preview-word-1', HTMLElement);
    const highlight1 = getRequiredEl('highlight-preview-word-1', HTMLElement);

    expect(toggle.checked).toBe(true);
    expect(aiPreviewToggle.checked).toBe(true);
    expect(aiPreviewToggle.disabled).toBe(false);
    expect(select.value).toBe('default');
    expect(preview1.style.textDecorationStyle).toBe('solid');
    expect(highlight1.getAttribute('data-color-profile')).toBe('default');

    aiPreviewToggle.checked = false;
    aiPreviewToggle.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(async () => {
      const state = await store.loadState();
      expect(state.settings.realtimeAiPreviewEnabled).toBe(false);
    });

    select.value = 'protanopia';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => {
      expect(preview1.getAttribute('data-color-profile')).toBe('protanopia');
      expect(highlight1.getAttribute('data-color-profile')).toBe('protanopia');
    });
    expect(preview1.style.textDecorationStyle).toBe('solid');
    expect(desc.textContent).toBe(COLOR_VISION_THEMES.protanopia.description);

    select.value = 'achromatopsia';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => {
      expect(preview1.style.textDecorationStyle).toBe('dashed');
    });

    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => {
      expect(select.disabled).toBe(true);
      expect(aiPreviewToggle.disabled).toBe(true);
    });
  });
});
