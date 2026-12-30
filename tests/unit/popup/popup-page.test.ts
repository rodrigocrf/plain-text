// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initializePopupPage, type PopupActionsAdapter } from '@/popup/index';
import { LGPD_CONSENT_VERSION } from '@/shared/constants';
import { DEFAULT_EXTENSION_SETTINGS, type ExtensionSettings } from '@/shared/storage-schema';

function mountPopupHtml(): void {
  const htmlPath = path.resolve(import.meta.dirname, '../../../src/entrypoints/popup/index.html');
  const rawHtml = fs
    .readFileSync(htmlPath, 'utf8')
    .replace(/<link[^>]*>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');
  const parsed = new DOMParser().parseFromString(rawHtml, 'text/html');
  document.body.replaceChildren(...Array.from(parsed.body.childNodes));
}

describe('popup da extensão', () => {
  beforeEach(() => {
    mountPopupHtml();
  });

  it('exibe status pronto quando chave e consentimento estão ativos e abre editor/opções fechando o popup', async () => {
    const readySettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-28T12:00:00.000Z',
        },
      },
    };
    const openEditorSpy = vi.fn(() => Promise.resolve());
    const openOptionsSpy = vi.fn(() => Promise.resolve());
    const closeSpy = vi.fn();

    const adapter: PopupActionsAdapter = {
      loadStatus: () => Promise.resolve({ settings: readySettings, hasGeminiKey: true }),
      openEditor: openEditorSpy,
      openOptions: openOptionsSpy,
      closePopup: closeSpy,
    };

    await initializePopupPage({ doc: document, adapter });

    const statusCard = document.getElementById('popup-status-card');
    expect(statusCard?.getAttribute('data-status')).toBe('ready');
    expect(document.getElementById('popup-status-title')?.textContent).toContain('pronta');

    document.getElementById('open-editor-btn')?.click();
    await vi.waitFor(() => {
      expect(openEditorSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    document.getElementById('open-options-btn')?.click();
    await vi.waitFor(() => {
      expect(openOptionsSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('sinaliza pendência quando falta chave de API ou consentimento LGPD', async () => {
    const adapter: PopupActionsAdapter = {
      loadStatus: () =>
        Promise.resolve({ settings: DEFAULT_EXTENSION_SETTINGS, hasGeminiKey: false }),
      openEditor: () => Promise.resolve(),
      openOptions: () => Promise.resolve(),
      closePopup: () => {},
    };

    await initializePopupPage({ doc: document, adapter });

    const statusCard = document.getElementById('popup-status-card');
    expect(statusCard?.getAttribute('data-status')).toBe('pending');
    expect(document.getElementById('popup-status-title')?.textContent).toContain('pendente');
  });

  it('alterna entre modo claro e modo escuro pelo botão do cabeçalho e persiste a preferência', async () => {
    const saveThemeSpy = vi.fn(() => Promise.resolve());
    const adapter: PopupActionsAdapter = {
      loadStatus: () =>
        Promise.resolve({
          settings: { ...DEFAULT_EXTENSION_SETTINGS, themeMode: 'light' },
          hasGeminiKey: true,
        }),
      openEditor: () => Promise.resolve(),
      openOptions: () => Promise.resolve(),
      closePopup: () => {},
      saveThemeMode: saveThemeSpy,
    };

    await initializePopupPage({ doc: document, adapter });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    const toggleBtn = document.getElementById('theme-toggle-btn');
    toggleBtn?.click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(saveThemeSpy).toHaveBeenCalledWith('dark');

    toggleBtn?.click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(saveThemeSpy).toHaveBeenCalledWith('light');
  });
});
