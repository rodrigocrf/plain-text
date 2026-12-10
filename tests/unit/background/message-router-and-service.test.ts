import { describe, expect, it, vi } from 'vitest';
import {
  routeRuntimeMessage,
  type MessageRouterDeps,
  type MessageSenderInfo,
} from '@/background/message-router';
import { InMemoryRateLimitStore, SlidingWindowRateLimiter } from '@/background/rate-limiter';
import { RevisionService } from '@/background/revision-service';
import { SpellcheckService } from '@/background/spellcheck-service';
import { createInMemoryStorageService } from '@/background/storage-service';
import { HunspellChecker } from '@/core/spellcheck/hunspell-checker';
import { LGPD_CONSENT_VERSION, MAX_TEXT_LENGTH_CHARS, PROTOCOL_VERSION } from '@/shared/constants';
import { parseContentRuntimeRequest } from '@/shared/messages';
import {
  DEFAULT_EXTENSION_SETTINGS,
  parseExtensionSettings,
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
        colorVisionProfile: 'default',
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
    if (res && res.ok && 'correctedText' in res) {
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
      issues: [{ start: 6, end: 13 }],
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
});
