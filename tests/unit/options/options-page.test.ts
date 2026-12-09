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
  withGrantedConsent,
  withRevokedConsent,
} from '@/options/options-store';
import { LGPD_CONSENT_VERSION } from '@/shared/constants';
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

  it('valida transições puras de provedor, consentimento LGPD e domínios desativados', () => {
    const blockedStub = withActiveProvider(DEFAULT_EXTENSION_SETTINGS, 'chrome-builtin');
    expect(blockedStub.activeProvider).toBe('gemini');

    const withLt = withActiveProvider(DEFAULT_EXTENSION_SETTINGS, 'languagetool');
    expect(withLt.activeProvider).toBe('languagetool');

    const consented = withGrantedConsent(withLt, 'gemini', '2026-12-09T12:00:00.000Z');
    expect(hasActiveConsent(consented, 'gemini')).toBe(true);
    expect(hasActiveConsent(consented, 'languagetool')).toBe(false);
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
  });

  it('salva e remove chave BYOK sem mantê-la no campo e testa conexão via Service Worker', async () => {
    const testConnectionSpy = vi.fn(() => Promise.resolve({ ok: true as const }));
    const store = createInMemoryOptionsStore(DEFAULT_EXTENSION_SETTINGS, false, testConnectionSpy);

    await initializeOptionsPage({ doc: document, store });

    const keyStatus = getRequiredEl('gemini-key-status', HTMLElement);
    const keyInput = getRequiredEl('gemini-api-key', HTMLInputElement);
    const keyForm = getRequiredEl('gemini-key-form', HTMLFormElement);
    const testBtn = getRequiredEl('test-connection-btn', HTMLButtonElement);
    const removeBtn = getRequiredEl('remove-key-btn', HTMLButtonElement);
    const banner = getRequiredEl('global-status', HTMLElement);

    expect(keyStatus.textContent).toContain('Nenhuma chave');
    expect(removeBtn.disabled).toBe(true);

    keyInput.value = 'demo-local-key-value';
    keyForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(keyStatus.textContent).toContain('chrome.storage.local');
    });
    expect(keyInput.value).toBe('');
    expect(removeBtn.disabled).toBe(false);

    testBtn.click();
    await vi.waitFor(() => {
      expect(banner.textContent).toContain('Conexão validada');
    });
    expect(testConnectionSpy).toHaveBeenCalledWith('gemini');

    removeBtn.click();
    await vi.waitFor(() => {
      expect(keyStatus.textContent).toContain('Nenhuma chave');
    });
  });

  it('exibe aviso do Gemini Free Tier, atribuição do LanguageTool sem nofollow, e gerencia consentimento e blocklist', async () => {
    const store = createInMemoryOptionsStore(DEFAULT_EXTENSION_SETTINGS, false);
    await initializeOptionsPage({ doc: document, store });

    // Verifica presença do aviso obrigatório de Unpaid Services e link do LanguageTool sem nofollow
    expect(document.body.textContent).toContain('Unpaid Services');
    const ltLink = document.querySelector<HTMLAnchorElement>('a[href="https://languagetool.org"]');
    expect(ltLink).not.toBeNull();
    expect(ltLink?.getAttribute('rel') ?? '').not.toContain('nofollow');

    // Aceita e revoga consentimento do Gemini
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

    // Adiciona e remove site desativado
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
});
