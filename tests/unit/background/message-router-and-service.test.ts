import { describe, expect, it, vi } from 'vitest';
import { EditorDraftStore } from '@/background/editor-draft-store';
import {
  routeRuntimeMessage,
  type MessageRouterDeps,
  type MessageSenderInfo,
} from '@/background/message-router';
import {
  ChromeSessionRateLimitStore,
  InMemoryRateLimitStore,
  SlidingWindowRateLimiter,
} from '@/background/rate-limiter';
import { RevisionService } from '@/background/revision-service';
import { SpellcheckService } from '@/background/spellcheck-service';
import { ChromeStorageService, createInMemoryStorageService } from '@/background/storage-service';
import { HunspellChecker } from '@/core/spellcheck/hunspell-checker';
import { LGPD_CONSENT_VERSION, MAX_TEXT_LENGTH_CHARS, PROTOCOL_VERSION } from '@/shared/constants';
import { parseContentRuntimeRequest } from '@/shared/messages';
import {
  DEFAULT_EXTENSION_SETTINGS,
  parseExtensionSettings,
  STORAGE_KEYS,
  type ExtensionSettings,
} from '@/shared/storage-schema';

const RUNTIME_ID = 'ext-test-id';

function trustedContentSender(url = 'https://web.whatsapp.com/'): MessageSenderInfo {
  return { id: RUNTIME_ID, url, tab: { id: 42 } };
}

function createDeps(
  settings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS,
  geminiApiKey: string | null = 'test-gemini-key',
  fetchImpl?: typeof fetch,
  maxRequests = 15
): { deps: MessageRouterDeps; openOptionsSpy: ReturnType<typeof vi.fn> } {
  const storage = createInMemoryStorageService(settings, geminiApiKey);
  const rateLimiter = new SlidingWindowRateLimiter({
    store: new InMemoryRateLimitStore(),
    maxRequests,
    windowMs: 60_000,
  });
  const revisionService = new RevisionService({
    storage,
    rateLimiter,
    ...(fetchImpl ? { fetchImpl } : {}),
    sleepImpl: () => Promise.resolve(),
    maxRetries: 0,
  });
  const openOptionsSpy = vi.fn(() => Promise.resolve());

  return {
    deps: {
      runtimeId: RUNTIME_ID,
      allowLocalhostHttp: false,
      storage,
      revisionService,
      openOptionsPage: openOptionsSpy,
    },
    openOptionsSpy,
  };
}

describe('messages, message-router e revision-service', () => {
  it('rejeita payloads malformados, chaves proibidas e textos acima de MAX_TEXT_LENGTH_CHARS', () => {
    expect(parseContentRuntimeRequest(null).ok).toBe(false);
    expect(
      parseContentRuntimeRequest({ type: 'UNKNOWN', protocolVersion: 1, requestId: 'a' }).ok
    ).toBe(false);
    expect(
      parseContentRuntimeRequest({
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'req-1',
        text: 'Olá',
        language: 'pt-BR',
        apiKey: 'nao-permitido',
      }).ok
    ).toBe(false);
    expect(
      parseContentRuntimeRequest({
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'req-2',
        text: 'a'.repeat(MAX_TEXT_LENGTH_CHARS + 1),
        language: 'pt-BR',
      })
    ).toEqual({
      ok: false,
      error: { code: 'TEXT_TOO_LONG', retryable: false },
    });
  });

  it('normaliza configurações legadas de provedor removido para o provedor padrão de IA (gemini)', () => {
    const migrated = parseExtensionSettings({ activeProvider: 'legacy-non-ai-provider' });
    expect(migrated.activeProvider).toBe('gemini');
  });

  it('rejeita remetentes não confiáveis e abre página de opções via OPEN_OPTIONS', async () => {
    const { deps, openOptionsSpy } = createDeps();

    expect(
      await routeRuntimeMessage(
        { type: 'OPEN_OPTIONS', protocolVersion: PROTOCOL_VERSION, requestId: 'r1' },
        { id: 'outro-id', url: 'https://exemplo.com', tab: { id: 1 } },
        deps
      )
    ).toBeNull();

    expect(
      await routeRuntimeMessage(
        { type: 'OPEN_OPTIONS', protocolVersion: PROTOCOL_VERSION, requestId: 'r2' },
        { id: RUNTIME_ID, url: 'chrome://settings', tab: { id: 1 } },
        deps
      )
    ).toBeNull();

    // about:blank top-level ou iframe sandboxed (origin: 'null') permanece bloqueado (fail-closed)
    expect(
      await routeRuntimeMessage(
        { type: 'OPEN_OPTIONS', protocolVersion: PROTOCOL_VERSION, requestId: 'r-about-null' },
        { id: RUNTIME_ID, url: 'about:blank', origin: 'null', tab: { id: 1 } },
        deps
      )
    ).toBeNull();

    // Subframe same-origin about:blank (ex.: TinyMCE/CKEditor 4) com origin HTTPS confiável é aceito
    const iframeRes = await routeRuntimeMessage(
      { type: 'GET_PUBLIC_CONFIG', protocolVersion: PROTOCOL_VERSION, requestId: 'r-about-https' },
      { id: RUNTIME_ID, url: 'about:blank', origin: 'https://cms.exemplo.com', tab: { id: 1 } },
      deps
    );
    expect(iframeRes?.ok).toBe(true);

    const response = await routeRuntimeMessage(
      { type: 'OPEN_OPTIONS', protocolVersion: PROTOCOL_VERSION, requestId: 'r3' },
      trustedContentSender(),
      deps
    );
    expect(response).toEqual({ ok: true, requestId: 'r3' });
    expect(openOptionsSpy).toHaveBeenCalledTimes(1);
  });

  it('GET_PUBLIC_CONFIG nunca expõe chave de API e respeita domínios desativados', async () => {
    const settings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      disabledDomains: ['whatsapp.com'],
    };
    const { deps } = createDeps(settings, 'segredo-jamais-exposto');

    const response = await routeRuntimeMessage(
      { type: 'GET_PUBLIC_CONFIG', protocolVersion: PROTOCOL_VERSION, requestId: 'cfg-1' },
      trustedContentSender('https://web.whatsapp.com/'),
      deps
    );

    expect(JSON.stringify(response)).not.toContain('segredo-jamais-exposto');
    expect(response).toEqual({
      ok: true,
      requestId: 'cfg-1',
      config: {
        activeProvider: 'gemini',
        hasConsentForActiveProvider: false,
        isDomainDisabled: true,
        hasSeenOnboardingTooltip: false,
        realtimeSpellcheckEnabled: true,
        realtimeAiPreviewEnabled: true,
        colorVisionProfile: 'default',
        correctionShortcut: 'Tab',
        customCorrectionShortcut: null,
        themeMode: 'system',
      },
    });
  });

  it('exige consentimento LGPD antes de chamar provedor externo e aplica rate limiting local', async () => {
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"correctedText":"Olá, mundo!"}' }] } }],
          }),
          { status: 200 }
        )
      )
    );

    const { deps: noConsentDeps } = createDeps(DEFAULT_EXTENSION_SETTINGS, 'demo-key', fetchSpy);
    const blocked = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'rev-no-consent',
        text: 'Ola mundo',
        language: 'pt-BR',
      },
      trustedContentSender(),
      noConsentDeps
    );
    expect(blocked).toEqual({
      ok: false,
      requestId: 'rev-no-consent',
      error: { code: 'CONSENT_REQUIRED', retryable: false },
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-09T12:00:00.000Z',
        },
      },
    };
    const { deps: limitedDeps } = createDeps(consentedSettings, 'demo-key', fetchSpy, 1);

    const first = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'rev-1',
        text: 'Ola mundo',
        language: 'pt-BR',
      },
      trustedContentSender(),
      limitedDeps
    );
    expect(first?.ok).toBe(true);

    const second = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'rev-2',
        text: 'Outro texto diferente',
        language: 'pt-BR',
      },
      trustedContentSender(),
      limitedDeps
    );
    expect(second?.ok).toBe(false);
    if (second && !second.ok) {
      expect(second.error.code).toBe('RATE_LIMITED');
      expect(second.error.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it('divide textos longos em blocos por parágrafo e remonta preservando separadores', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        correctedText: 'Parágrafo revisado com clareza e correção gramatical. '
                          .repeat(25)
                          .trim(),
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      )
    );

    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-09T12:00:00.000Z',
        },
      },
    };

    const p1 = 'Paragrafo revisado com clareza e correcao gramatical. '.repeat(25).trim();
    const p2 = 'Paragrafo revisado com clareza e correcao gramatical. '.repeat(25).trim();
    const longText = `${p1}\n\n${p2}`;

    const { deps } = createDeps(consentedSettings, 'demo-key', fetchMock);
    const res = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'rev-long',
        text: longText,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res?.ok).toBe(true);
    if (res && res.ok && 'providerId' in res) {
      expect(res.correctedText).toContain('\n\n');
      expect(res.providerId).toBe('gemini');
    }
  });

  it('aceita TEST_PROVIDER_CONNECTION somente da página de opções da extensão e retorna modelo resolvido', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-3.5-flash-lite',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
          }),
          { status: 200 }
        )
      )
    );
    const { deps } = createDeps(DEFAULT_EXTENSION_SETTINGS, 'demo-key', fetchMock);

    const fromWeb = await routeRuntimeMessage(
      {
        type: 'TEST_PROVIDER_CONNECTION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 't-web',
        providerId: 'gemini',
      },
      trustedContentSender(),
      deps
    );
    expect(fromWeb).toEqual({
      ok: false,
      requestId: 'unknown',
      error: { code: 'INVALID_PAYLOAD', retryable: false },
    });

    const fromOptions = await routeRuntimeMessage(
      {
        type: 'TEST_PROVIDER_CONNECTION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 't-opt',
        providerId: 'gemini',
      },
      { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/options.html` },
      deps
    );
    expect(fromOptions).toEqual({
      ok: true,
      requestId: 't-opt',
      modelId: 'gemini-3.5-flash-lite',
    });
  });

  it('executa SPELLCHECK_TEXT 100% offline sem consentimento externo, respeita blocklist e bloqueia conteúdo sensível', async () => {
    const miniChecker = new HunspellChecker('SET UTF-8\n', '2\nteste\nsistema\n');
    const storage = createInMemoryStorageService(DEFAULT_EXTENSION_SETTINGS, null);
    const spellcheckService = new SpellcheckService({
      storage,
      loadChecker: () => Promise.resolve(miniChecker),
    });
    const { deps } = createDeps(DEFAULT_EXTENSION_SETTINGS, null);
    const routerDeps: MessageRouterDeps = { ...deps, storage, spellcheckService };

    const res = await routeRuntimeMessage(
      {
        type: 'SPELLCHECK_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sc-1',
        text: 'Teste corrije sistema',
        language: 'pt-BR',
      },
      trustedContentSender(),
      routerDeps
    );
    expect(res).toEqual({
      ok: true,
      requestId: 'sc-1',
      issues: [
        {
          start: 6,
          end: 13,
          description:
            'Palavra não reconhecida na ortografia oficial do português; verifique a grafia ou acentuação.',
        },
      ],
    });

    // Conteúdo com chave/cartão sensível não deve ser processado nem gerar spans
    const fakeKeyToken = ['AIza', 'SyDemoKeyValue12345678901234567890'].join('');
    const sensitiveRes = await routeRuntimeMessage(
      {
        type: 'SPELLCHECK_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sc-2',
        text: `corrije ${fakeKeyToken}`,
        language: 'pt-BR',
      },
      trustedContentSender(),
      routerDeps
    );
    expect(sensitiveRes).toEqual({
      ok: true,
      requestId: 'sc-2',
      issues: [],
    });

    // Desativado nas configurações -> lista vazia
    await storage.saveSettings({
      ...DEFAULT_EXTENSION_SETTINGS,
      realtimeSpellcheckEnabled: false,
    });
    const disabledRes = await routeRuntimeMessage(
      {
        type: 'SPELLCHECK_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sc-3',
        text: 'teste corrije',
        language: 'pt-BR',
      },
      trustedContentSender(),
      routerDeps
    );
    expect(disabledRes).toEqual({
      ok: true,
      requestId: 'sc-3',
      issues: [],
    });
  });

  it('reutiliza cache volátil em RAM e aplica coalescência single-flight em REVISE_TEXT concorrentes', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-10T12:00:00.000Z',
        },
      },
    };

    let resolveInFlight: ((res: Response) => void) | undefined;
    const delayedFetch = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveInFlight = resolve;
        })
    );
    const { deps } = createDeps(consentedSettings, 'demo-key', delayedFetch);
    const text = 'nos vai chegar amanha';

    const firstPromise = routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sf-1',
        text,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    const secondPromise = routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sf-2',
        text,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );

    await vi.waitFor(() => {
      expect(delayedFetch).toHaveBeenCalledTimes(1);
    });
    resolveInFlight?.(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"correctedText":"Nós vamos chegar amanhã."}' }],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const [r1, r2] = await Promise.all([firstPromise, secondPromise]);
    expect(delayedFetch).toHaveBeenCalledTimes(1);
    expect(r1?.ok).toBe(true);
    expect(r2?.ok).toBe(true);

    // Chamada subsequente para o mesmo texto acerta o cache em RAM com 0 chamadas adicionais
    const r3 = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sf-3',
        text,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(delayedFetch).toHaveBeenCalledTimes(1);
    expect(r3?.ok).toBe(true);
  });

  it('reaproveita cache por parágrafo ao editar apenas parte de um texto multiparágrafo', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-10T12:00:00.000Z',
        },
      },
    };

    const sentPayloads: string[] = [];
    const fetchMock = vi.fn<typeof fetch>((_url, init) => {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      sentPayloads.push(bodyStr);

      let corrected = 'Segundo parágrafo revisado.';
      if (bodyStr.includes('Primeiro paragrafo') && bodyStr.includes('Segundo paragrafo')) {
        corrected = 'Primeiro parágrafo revisado.\n\nSegundo parágrafo revisado.';
      } else if (bodyStr.includes('Terceiro paragrafo')) {
        corrected = 'Terceiro parágrafo novo.';
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ correctedText: corrected }) }] } },
            ],
          }),
          { status: 200 }
        )
      );
    });

    const { deps } = createDeps(consentedSettings, 'demo-key', fetchMock);

    // 1ª revisão: texto multiparágrafo completo vai em 1 única requisição
    const first = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'para-1',
        text: 'Primeiro paragrafo.\n\nSegundo paragrafo.',
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(first?.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2ª revisão: mantém o 1º parágrafo já corrigido e adiciona um novo 3º parágrafo
    const second = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'para-2',
        text: 'Primeiro parágrafo revisado.\n\nTerceiro paragrafo.',
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentPayloads[1]).not.toContain('Primeiro parágrafo revisado.');
    expect(sentPayloads[1]).toContain('Terceiro paragrafo.');
    expect(second?.ok).toBe(true);
    if (second && second.ok && 'providerId' in second) {
      expect(second.correctedText).toBe('Primeiro parágrafo revisado.\n\nTerceiro parágrafo novo.');
    }
  });

  it('reaproveita cache incremental por sentença no mesmo parágrafo sem reenviar frases inalteradas', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-24T12:00:00.000Z',
        },
      },
    };

    const sentPayloads: string[] = [];
    const fetchMock = vi.fn<typeof fetch>((_url, init) => {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      sentPayloads.push(bodyStr);

      const isInitialPair = bodyStr.includes('Primeira frase com erro');
      const corrected = isInitialPair
        ? 'Primeira frase com erro corrigido. Segunda frase antiga.'
        : 'Terceira frase nova com erro corrigido.';
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ correctedText: corrected }) }] } },
            ],
          }),
          { status: 200 }
        )
      );
    });

    const { deps } = createDeps(consentedSettings, 'demo-key', fetchMock);

    // 1ª pré-análise envia o parágrafo completo em 1 requisição com schema compacto (sem explanations)
    const first = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sent-1',
        text: 'Primeira frase com erro. Segunda frase antiga.',
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ ok: true, source: 'ai' });
    const firstReqBody = JSON.parse(sentPayloads[0] ?? '{}') as {
      generationConfig?: { responseSchema?: { required?: string[] } };
    };
    expect(firstReqBody.generationConfig?.responseSchema?.required).toEqual(['correctedText']);

    // 2ª pré-análise mantém a 1ª frase já corrigida e edita apenas a 2ª frase
    const second = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'sent-2',
        text: 'Primeira frase com erro corrigido. Terceira frase nova com erro.',
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentPayloads[1]).not.toContain('Primeira frase com erro corrigido.');
    expect(sentPayloads[1]).toContain('Terceira frase nova com erro.');
    expect(second).toMatchObject({
      ok: true,
      source: 'ai',
      correctedText: 'Primeira frase com erro corrigido. Terceira frase nova com erro corrigido.',
    });
  });

  it('valida remetente em WARMUP e pré-aquece storage + rate limiter', async () => {
    const { deps } = createDeps();

    expect(
      await routeRuntimeMessage(
        { type: 'WARMUP', protocolVersion: PROTOCOL_VERSION, requestId: 'wu-bad' },
        { id: 'outro-id', url: 'https://exemplo.com', tab: { id: 1 } },
        deps
      )
    ).toBeNull();

    const okRes = await routeRuntimeMessage(
      { type: 'WARMUP', protocolVersion: PROTOCOL_VERSION, requestId: 'wu-1' },
      trustedContentSender(),
      deps
    );
    expect(okRes).toEqual({ ok: true, requestId: 'wu-1' });
  });

  it('usa cache em memória no ChromeStorageService e ChromeSessionRateLimitStore invalidando via storage.onChanged', async () => {
    const localData: Record<string, unknown> = {
      [STORAGE_KEYS.settings]: DEFAULT_EXTENSION_SETTINGS,
      [STORAGE_KEYS.geminiApiKey]: 'key-inicial',
      [STORAGE_KEYS.geminiResolvedModel]: 'gemini-2.5-flash',
      [STORAGE_KEYS.hasSeenOnboardingTooltip]: true,
    };
    const sessionData: Record<string, unknown> = {
      [STORAGE_KEYS.rateLimitTimestamps]: [1_000],
    };
    const listeners: Array<
      (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
    > = [];

    const localGetSpy = vi.fn((keys: string | string[]) => {
      if (Array.isArray(keys)) {
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          out[k] = localData[k];
        }
        return Promise.resolve(out);
      }
      return Promise.resolve({ [keys]: localData[keys] });
    });
    const sessionGetSpy = vi.fn((key: string) => Promise.resolve({ [key]: sessionData[key] }));

    const prevChrome: unknown = Reflect.get(globalThis, 'chrome');
    Reflect.set(globalThis, 'chrome', {
      storage: {
        local: {
          get: localGetSpy,
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(localData, items);
            return Promise.resolve();
          }),
          remove: vi.fn(() => Promise.resolve()),
        },
        session: {
          get: sessionGetSpy,
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(sessionData, items);
            return Promise.resolve();
          }),
        },
        onChanged: {
          addListener: (
            fn: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
          ) => {
            listeners.push(fn);
          },
          removeListener: (
            fn: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
          ) => {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) {
              listeners.splice(idx, 1);
            }
          },
        },
      },
    });

    try {
      const storage = new ChromeStorageService();
      const rateStore = new ChromeSessionRateLimitStore();

      await storage.warmup();
      expect(localGetSpy).toHaveBeenCalledTimes(1);

      // Leituras repetidas vêm do cache em RAM (0 novos IPCs)
      expect(await storage.getGeminiApiKey()).toBe('key-inicial');
      expect(await storage.getGeminiModelId()).toBe('gemini-2.5-flash');
      expect(await storage.hasSeenOnboardingTooltip()).toBe(true);
      await storage.getSettings();
      expect(localGetSpy).toHaveBeenCalledTimes(1);

      // Alteração externa via onChanged invalida apenas a chave alterada
      localData[STORAGE_KEYS.geminiApiKey] = 'key-atualizada';
      for (const listener of listeners) {
        listener(
          {
            [STORAGE_KEYS.geminiApiKey]: { oldValue: 'key-inicial', newValue: 'key-atualizada' },
          },
          'local'
        );
      }
      expect(await storage.getGeminiApiKey()).toBe('key-atualizada');
      expect(localGetSpy).toHaveBeenCalledTimes(2);

      // Rate limit store lê 1x do session storage e reaproveita em RAM
      expect(await rateStore.readTimestamps()).toEqual([1_000]);
      expect(await rateStore.readTimestamps()).toEqual([1_000]);
      expect(sessionGetSpy).toHaveBeenCalledTimes(1);

      storage.dispose();
      rateStore.dispose();
    } finally {
      if (prevChrome === undefined) {
        Reflect.deleteProperty(globalThis, 'chrome');
      } else {
        Reflect.set(globalThis, 'chrome', prevChrome);
      }
    }
  });

  it('reaproveita linhas inalteradas no spellcheck incremental sem reavaliar palavras já cacheadas', async () => {
    const isWordCorrectSpy = vi.fn((word: string) => word.toLowerCase() !== 'corrije');
    const storage = createInMemoryStorageService(DEFAULT_EXTENSION_SETTINGS, null);
    const spellcheckService = new SpellcheckService({
      storage,
      loadChecker: () => Promise.resolve({ isWordCorrect: isWordCorrectSpy }),
    });

    const firstIssues = await spellcheckService.spellcheckText({
      text: 'Primeira linha ok.\nSegunda linha corrije.',
      senderHostname: 'app.exemplo.com',
    });
    expect(firstIssues).toEqual([
      {
        start: 33,
        end: 40,
        description:
          'Palavra não reconhecida na ortografia oficial do português; verifique a grafia ou acentuação.',
      },
    ]);
    const callsAfterFirst = isWordCorrectSpy.mock.calls.length;

    // Altera apenas a 2ª linha; 1ª linha vem do cache sem chamar o checker para ela
    const secondIssues = await spellcheckService.spellcheckText({
      text: 'Primeira linha ok.\nNova linha corrije.',
      senderHostname: 'app.exemplo.com',
    });
    expect(secondIssues).toEqual([
      {
        start: 30,
        end: 37,
        description:
          'Palavra não reconhecida na ortografia oficial do português; verifique a grafia ou acentuação.',
      },
    ]);
    const deltaCalls = isWordCorrectSpy.mock.calls.length - callsAfterFirst;
    expect(deltaCalls).toBeLessThan(callsAfterFirst);
  });

  it('executa PREVIEW_REVISION respeitando LGPD/configuração, retorna todos os spans de erro e reaproveita cache no REVISE_TEXT', async () => {
    const original =
      'A solução mais barata seria instalar 2 cartuchos paralelos, porém, não recomendamos a utilização de insumos paralelos e consequentimente não os vendemos.';
    const corrected =
      'A solução mais barata seria instalar 2 cartuchos paralelos; porém, não recomendamos a utilização de insumos paralelos e, consequentemente, não os vendemos.';

    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ correctedText: corrected }) }] } },
            ],
          }),
          { status: 200 }
        )
      )
    );

    // Sem consentimento -> skip silencioso sem chamada de rede
    const { deps: noConsentDeps } = createDeps(DEFAULT_EXTENSION_SETTINGS, 'demo-key', fetchSpy);
    const skippedNoConsent = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-no-consent',
        text: original,
        language: 'pt-BR',
      },
      trustedContentSender(),
      noConsentDeps
    );
    expect(skippedNoConsent).toEqual({
      ok: true,
      requestId: 'pv-no-consent',
      issues: [],
      source: 'skipped',
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Com consentimento mas realtimeAiPreviewEnabled=false -> skip silencioso sem rede
    const offlineOnlySettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      realtimeAiPreviewEnabled: false,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-14T12:00:00.000Z',
        },
      },
    };
    const { deps: offlineOnlyDeps } = createDeps(offlineOnlySettings, 'demo-key', fetchSpy);
    const skippedDisabled = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-disabled',
        text: original,
        language: 'pt-BR',
      },
      trustedContentSender(),
      offlineOnlyDeps
    );
    expect(skippedDisabled).toEqual({
      ok: true,
      requestId: 'pv-disabled',
      issues: [],
      source: 'skipped',
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Com consentimento + opção ativa -> chama IA 1x, retorna todos os 3 spans e correctedText validado (fonte única)
    const consentedSettings: ExtensionSettings = {
      ...offlineOnlySettings,
      realtimeAiPreviewEnabled: true,
    };
    const { deps } = createDeps(consentedSettings, 'demo-key', fetchSpy);
    const previewRes = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-ok',
        text: original,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(previewRes?.ok).toBe(true);
    if (previewRes && previewRes.ok && 'source' in previewRes) {
      expect(previewRes.source).toBe('ai');
      expect(previewRes.issues.map((s) => original.slice(s.start, s.end))).toEqual([
        'paralelos,',
        'e',
        'consequentimente',
      ]);
      expect(previewRes.issues.map((s) => s.suggestion)).toEqual([
        'paralelos;',
        'e,',
        'consequentemente,',
      ]);
      expect(previewRes.issues.map((s) => s.description)).toEqual([
        'Usa-se ponto e vírgula antes de "porém" para marcar pausa maior entre orações coordenadas.',
        'Deve haver vírgula para isolar a expressão intercalada "consequentemente" na frase.',
        'A grafia ou flexão da palavra deve seguir a norma ortográfica e gramatical do português; deve haver vírgula para fechar o isolamento da expressão intercalada na frase.',
      ]);
      expect(previewRes.correctedText).toBe(corrected);
    }

    // Duplo clique subsequente (REVISE_TEXT) para o mesmo texto acerta o cache em RAM com 0 novas chamadas HTTP
    const applyRes = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'rev-cached',
        text: original,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(applyRes?.ok).toBe(true);
    if (applyRes && applyRes.ok && 'providerId' in applyRes) {
      expect(applyRes.correctedText).toBe(corrected);
    }
  });

  it('aborta pré-análise obsoleta da mesma aba ao receber texto mais recente', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-14T12:00:00.000Z',
        },
      },
    };

    const signals: AbortSignal[] = [];
    const fetchAbortable = vi.fn<typeof fetch>((_url, init) => {
      const signal = init?.signal;
      if (signal) {
        signals.push(signal);
      }
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      if (bodyStr.includes('Primeiro rascunho')) {
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: '{"correctedText":"Segundo rascunho corrigido."}' }] } },
            ],
          }),
          { status: 200 }
        )
      );
    });

    const { deps } = createDeps(consentedSettings, 'demo-key', fetchAbortable);
    const firstPreview = routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-old',
        text: 'Primeiro rascunho com erro',
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    await vi.waitFor(() => {
      expect(signals.length).toBe(1);
    });

    // Nova pré-análise na mesma aba deve cancelar a requisição anterior imediatamente
    const secondPreview = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-new',
        text: 'Segundo rascunho com erro',
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    const firstResult = await firstPreview;
    expect(signals[0]?.aborted).toBe(true);
    // Cancelamento por texto mais recente NÃO deve impor retryAfterMs/backoff artificial
    expect(firstResult).toEqual({
      ok: true,
      requestId: 'pv-old',
      issues: [],
      source: 'skipped',
    });
    expect(secondPreview?.ok).toBe(true);
  });

  it('recupera de uma falha transitória HTTP 503 em PREVIEW_REVISION via 1 retry rápido', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-15T11:36:00.000Z',
        },
      },
    };

    let attempts = 0;
    const flakyFetch = vi.fn<typeof fetch>(() => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.resolve(new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 }));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        correctedText:
                          'Esse contato é do setor de manutenção, amigo; vou te enviar o contato do setor de vendas.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      );
    });

    const storage = createInMemoryStorageService(consentedSettings, 'demo-key');
    const rateLimiter = new SlidingWindowRateLimiter({
      store: new InMemoryRateLimitStore(),
      maxRequests: 15,
      windowMs: 60_000,
    });
    const revisionService = new RevisionService({
      storage,
      rateLimiter,
      fetchImpl: flakyFetch,
      sleepImpl: () => Promise.resolve(),
    });
    const routerDeps: MessageRouterDeps = {
      runtimeId: RUNTIME_ID,
      allowLocalhostHttp: false,
      storage,
      revisionService,
      openOptionsPage: () => Promise.resolve(),
    };

    const original =
      'Esse contato é do setor de manutenção, amigo, vou te enviar o contato do setor de vendas.';
    const res = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-503-retry',
        text: original,
        language: 'pt-BR',
      },
      trustedContentSender(),
      routerDeps
    );
    expect(attempts).toBe(2);
    expect(res?.ok).toBe(true);
    if (res && res.ok && 'source' in res) {
      expect(res.source).toBe('ai');
      expect(res.issues.map((s) => original.slice(s.start, s.end))).toEqual(['amigo,']);
    }
  });

  it('reserva cota do rate limiter para REVISE_TEXT explícito quando pré-análises atingem o teto brando', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-14T12:00:00.000Z',
        },
      },
    };

    const fastFetch = vi.fn<typeof fetch>((_url, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      const match = /Texto numero (\d+)/.exec(body);
      const n = match?.[1] ?? '0';
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ correctedText: `Texto número ${n}.` }) }],
                },
              },
            ],
          }),
          { status: 200 }
        )
      );
    });

    const { deps: quotaDeps } = createDeps(consentedSettings, 'demo-key', fastFetch, 15);
    for (let i = 1; i <= 10; i += 1) {
      const res = await routeRuntimeMessage(
        {
          type: 'PREVIEW_REVISION',
          protocolVersion: PROTOCOL_VERSION,
          requestId: `q-pv-${String(i)}`,
          text: `Texto numero ${String(i)}`,
          language: 'pt-BR',
        },
        trustedContentSender(),
        quotaDeps
      );
      expect(res && res.ok && 'source' in res ? res.source : null).toBe('ai');
    }

    const eleventhPreview = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'q-pv-11',
        text: 'Texto numero 11',
        language: 'pt-BR',
      },
      trustedContentSender(),
      quotaDeps
    );
    expect(eleventhPreview?.ok).toBe(true);
    if (eleventhPreview && eleventhPreview.ok && 'source' in eleventhPreview) {
      expect(eleventhPreview.source).toBe('skipped');
      expect(eleventhPreview.skipReason).toBe('rate_limited');
      expect(eleventhPreview.retryAfterMs).toBeGreaterThan(0);
    }

    // Duplo clique explícito ainda possui 5 vagas reservadas e consegue revisar normalmente
    const explicitRevise = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'q-rev-explicit',
        text: 'Texto numero 11',
        language: 'pt-BR',
      },
      trustedContentSender(),
      quotaDeps
    );
    expect(explicitRevise?.ok).toBe(true);
  });

  it('propaga explicações de regra da IA em PREVIEW_REVISION e mantém cache para o mesmo texto', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-18T12:00:00.000Z',
        },
      },
    };
    const original = 'Aceito mas não concordo com você.';
    const aiRule =
      'Deve haver vírgula antes de "mas" porque, neste caso, a conjunção indica oposição.';
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        correctedText: 'Aceito, mas não concordo com você.',
                        explanations: [
                          {
                            original: 'Aceito mas',
                            corrected: 'Aceito, mas',
                            rule: aiRule,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      )
    );

    const { deps } = createDeps(consentedSettings, 'demo-key', fetchSpy);
    const previewRes = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-rule-1',
        text: original,
        language: 'pt-BR',
      },
      trustedContentSender(),
      deps
    );
    expect(previewRes?.ok).toBe(true);
    if (previewRes && previewRes.ok && 'source' in previewRes) {
      expect(previewRes.source).toBe('ai');
      expect(previewRes.issues).toEqual([
        {
          start: 0,
          end: 6,
          description: aiRule,
          suggestion: 'Aceito,',
        },
      ]);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('usa backoff transitório curto em TIMEOUT de PREVIEW_REVISION e divide texto longo em blocos balanceados', async () => {
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-21T10:00:00.000Z',
        },
      },
    };

    const timeoutFetch = vi.fn<typeof fetch>(() =>
      Promise.reject(new DOMException('Aborted', 'AbortError'))
    );
    const { deps: timeoutDeps } = createDeps(consentedSettings, 'demo-key', timeoutFetch);
    const skippedRes = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-timeout-1',
        text: 'Texto com erro para testar timeout transitório.',
        language: 'pt-BR',
      },
      trustedContentSender(),
      timeoutDeps
    );
    expect(skippedRes).toEqual({
      ok: true,
      requestId: 'pv-timeout-1',
      issues: [],
      source: 'skipped',
      skipReason: 'transient_error',
      retryAfterMs: 4_000,
    });

    // HTTP 429 em preview falha rapidamente (sem retry bloqueante) e propaga Retry-After real + skipReason='rate_limited'
    const rateLimitFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', {
          status: 429,
          headers: { 'Retry-After': '60' },
        })
      )
    );
    const rateStorage = createInMemoryStorageService(consentedSettings, 'demo-key');
    const rateLimiter = new SlidingWindowRateLimiter({
      store: new InMemoryRateLimitStore(),
      maxRequests: 15,
      windowMs: 60_000,
    });
    const rateRevisionService = new RevisionService({
      storage: rateStorage,
      rateLimiter,
      fetchImpl: rateLimitFetch,
      sleepImpl: () => Promise.resolve(),
    });
    const rateRes = await routeRuntimeMessage(
      {
        type: 'PREVIEW_REVISION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'pv-429-fast',
        text: 'Texto com erro para testar 429 imediato.',
        language: 'pt-BR',
      },
      trustedContentSender(),
      {
        runtimeId: RUNTIME_ID,
        allowLocalhostHttp: false,
        storage: rateStorage,
        revisionService: rateRevisionService,
        openOptionsPage: () => Promise.resolve(),
      }
    );
    expect(rateLimitFetch).toHaveBeenCalledTimes(1);
    expect(rateRes).toEqual({
      ok: true,
      requestId: 'pv-429-fast',
      issues: [],
      source: 'skipped',
      skipReason: 'rate_limited',
      retryAfterMs: 60_000,
    });
  });

  it('gerencia OPEN_EDITOR com handoff efêmero em RAM, bloqueia conteúdo sensível e restringe CONSUME_EDITOR_DRAFT ao editor.html', async () => {
    const draftStore = new EditorDraftStore(30_000);
    const openedTokens: Array<string | undefined> = [];
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: '{"correctedText":"Nós vamos amanhã."}' }] } },
            ],
          }),
          { status: 200 }
        )
      )
    );
    const consentedSettings: ExtensionSettings = {
      ...DEFAULT_EXTENSION_SETTINGS,
      consents: {
        gemini: {
          accepted: true,
          consentVersion: LGPD_CONSENT_VERSION,
          acceptedAt: '2026-12-28T12:00:00.000Z',
        },
      },
    };
    const { deps } = createDeps(consentedSettings, 'demo-key', fetchMock);
    const routerDeps: MessageRouterDeps = {
      ...deps,
      editorDraftStore: draftStore,
      openEditorPage: (token) => {
        openedTokens.push(token);
        return Promise.resolve();
      },
    };

    // 1. Conteúdo sensível é bloqueado no OPEN_EDITOR (fail-closed)
    const fakeKey = ['AIza', 'B'.repeat(32)].join('');
    const blocked = await routeRuntimeMessage(
      {
        type: 'OPEN_EDITOR',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-sens',
        initialText: `Minha chave ${fakeKey}`,
      },
      trustedContentSender(),
      routerDeps
    );
    expect(blocked).toEqual({
      ok: false,
      requestId: 'ed-sens',
      error: { code: 'SENSITIVE_CONTENT_DETECTED', retryable: false },
    });
    expect(openedTokens).toHaveLength(0);

    // 2. Texto comum gera token efêmero de uso único
    const opened = await routeRuntimeMessage(
      {
        type: 'OPEN_EDITOR',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-ok',
        initialText: 'Nos vai amanha',
      },
      trustedContentSender(),
      routerDeps
    );
    expect(opened).toEqual({ ok: true, requestId: 'ed-ok' });
    const token = openedTokens[0];
    expect(typeof token).toBe('string');

    // 3. options.html NÃO pode consumir rascunho destinado ao editor.html
    const wrongPageConsume = await routeRuntimeMessage(
      {
        type: 'CONSUME_EDITOR_DRAFT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-wrong-page',
        token: token ?? '',
      },
      { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/options.html` },
      routerDeps
    );
    expect(wrongPageConsume).toEqual({
      ok: false,
      requestId: 'ed-wrong-page',
      error: { code: 'INVALID_PAYLOAD', retryable: false },
    });

    // 4. editor.html consome uma única vez e depois o token expira imediatamente
    const editorSender: MessageSenderInfo = {
      id: RUNTIME_ID,
      url: `chrome-extension://${RUNTIME_ID}/editor.html`,
      tab: { id: 99 },
    };
    const consumed = await routeRuntimeMessage(
      {
        type: 'CONSUME_EDITOR_DRAFT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-consume-1',
        token: token ?? '',
      },
      editorSender,
      routerDeps
    );
    expect(consumed).toEqual({
      ok: true,
      requestId: 'ed-consume-1',
      text: 'Nos vai amanha',
    });

    const consumedAgain = await routeRuntimeMessage(
      {
        type: 'CONSUME_EDITOR_DRAFT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-consume-2',
        token: token ?? '',
      },
      editorSender,
      routerDeps
    );
    expect(consumedAgain).toEqual({
      ok: true,
      requestId: 'ed-consume-2',
      text: null,
    });

    // 5. editor.html executa REVISE_TEXT normalmente pelo Service Worker e NÃO pode chamar TEST_PROVIDER_CONNECTION
    const editorRevise = await routeRuntimeMessage(
      {
        type: 'REVISE_TEXT',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-rev',
        text: 'Nos vai amanha',
        language: 'pt-BR',
      },
      editorSender,
      routerDeps
    );
    expect(editorRevise).toMatchObject({
      ok: true,
      requestId: 'ed-rev',
      correctedText: 'Nós vamos amanhã.',
    });

    const editorTestConn = await routeRuntimeMessage(
      {
        type: 'TEST_PROVIDER_CONNECTION',
        protocolVersion: PROTOCOL_VERSION,
        requestId: 'ed-forbid-test',
        providerId: 'gemini',
      },
      editorSender,
      routerDeps
    );
    expect(editorTestConn).toEqual({
      ok: false,
      requestId: 'ed-forbid-test',
      error: { code: 'INVALID_PAYLOAD', retryable: false },
    });
  });
});
