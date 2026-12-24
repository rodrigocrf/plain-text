import { describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/core/ai/ai-provider';
import { ChromeBuiltInProvider } from '@/providers/chrome-builtin-provider';
import {
  GeminiProvider,
  pickBestGeminiFlashModel,
  resolveThinkingConfigForModel,
} from '@/providers/gemini-provider';

const instantSleep = (): Promise<void> => Promise.resolve();

function createJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function toUrlString(input: RequestInfo | URL | undefined): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input?.url ?? '';
}

describe('AIProvider implementations', () => {
  it('GeminiProvider envia chave no cabeçalho x-goog-api-key, ignora partes thought e valida JSON estruturado', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        createJsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'Analisando ortografia...' },
                  { text: JSON.stringify({ correctedText: 'Nós vamos amanhã.' }) },
                ],
              },
            },
          ],
        })
      )
    );

    const provider = new GeminiProvider({
      apiKey: 'demo-key-for-unit-test',
      fetchImpl: fetchMock,
      sleepImpl: instantSleep,
    });

    const result = await provider.revise(
      { text: 'Nos vai amanha', language: 'pt-BR', requestId: 'req-1' },
      new AbortController().signal
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.correctedText).toBe('Nós vamos amanhã.');
      expect(result.value.providerId).toBe('gemini');
      expect(result.value.correctionCount).toBeGreaterThan(0);
    }

    const [calledUrl, calledInit] = fetchMock.mock.calls[0] ?? [];
    expect(toUrlString(calledUrl)).not.toContain('demo-key-for-unit-test');
    const headers = calledInit?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('demo-key-for-unit-test');

    // Valida retorno estruturado com explicações voltadas à regra e filtro de segurança
    const explainedFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        createJsonResponse({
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
                          rule: 'Deve haver vírgula antes de "mas" porque, neste caso, indica oposição.',
                        },
                        {
                          original: 'Aceito',
                          corrected: 'Aceito,',
                          rule: '<script>alert(1)</script>',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        })
      )
    );
    const explainedProvider = new GeminiProvider({
      apiKey: 'demo-key-for-unit-test',
      fetchImpl: explainedFetch,
      sleepImpl: instantSleep,
    });
    const explainedRes = await explainedProvider.revise(
      { text: 'Aceito mas não concordo com você.', language: 'pt-BR', requestId: 'req-exp' },
      new AbortController().signal
    );
    expect(explainedRes.ok).toBe(true);
    if (explainedRes.ok) {
      expect(explainedRes.value.explanations).toEqual([
        {
          original: 'Aceito mas',
          corrected: 'Aceito, mas',
          rule: 'Deve haver vírgula antes de "mas" porque, neste caso, indica oposição.',
        },
      ]);
    }
  });

  it('GeminiProvider usa schema compacto sem explanations quando includeExplanations=false para menor latência', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        createJsonResponse({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ correctedText: 'Nós vamos amanhã.' }) }],
              },
            },
          ],
        })
      )
    );

    const provider = new GeminiProvider({
      apiKey: 'demo-key-for-unit-test',
      fetchImpl: fetchMock,
      sleepImpl: instantSleep,
    });

    const compactResult = await provider.revise(
      {
        text: 'Nos vai amanha',
        language: 'pt-BR',
        requestId: 'req-compact',
        includeExplanations: false,
      },
      new AbortController().signal
    );
    expect(compactResult.ok).toBe(true);
    const rawBody = fetchMock.mock.calls[0]?.[1]?.body;
    const compactBody = JSON.parse(typeof rawBody === 'string' ? rawBody : '{}') as {
      generationConfig?: {
        maxOutputTokens?: number;
        responseSchema?: { required?: string[]; properties?: Record<string, unknown> };
      };
    };
    expect(compactBody.generationConfig?.responseSchema?.required).toEqual(['correctedText']);
    expect(compactBody.generationConfig?.responseSchema?.properties).not.toHaveProperty(
      'explanations'
    );
    expect(compactBody.generationConfig?.maxOutputTokens).toBeLessThan(512);
  });

  it('GeminiProvider descobre automaticamente modelo Flash ativo quando o modelo atual retorna 404', async () => {
    const onResolved = vi.fn();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = toUrlString(input);
      if (url.includes('/models/gemini-2.5-flash:generateContent')) {
        return Promise.resolve(createJsonResponse({ error: { status: 'NOT_FOUND' } }, 404));
      }
      if (url.endsWith('/v1beta/models')) {
        return Promise.resolve(
          createJsonResponse({
            models: [
              {
                name: 'models/gemini-3.5-flash-lite',
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/gemini-3.5-flash-image',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
          })
        );
      }
      return Promise.resolve(
        createJsonResponse({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ correctedText: 'Tudo corrigido.' }) }],
              },
            },
          ],
        })
      );
    });

    const provider = new GeminiProvider({
      apiKey: 'demo-key',
      modelId: 'gemini-2.5-flash',
      onModelResolved: onResolved,
      fetchImpl: fetchMock,
      sleepImpl: instantSleep,
    });

    const result = await provider.revise(
      { text: 'Tudo corrijido', language: 'pt-BR', requestId: 'req-404' },
      new AbortController().signal
    );

    expect(result.ok).toBe(true);
    expect(onResolved).toHaveBeenCalledWith('gemini-3.5-flash-lite');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('GeminiProvider distingue 400 API_KEY_INVALID, retenta 429/5xx e trata timeout/JSON quebrado', async () => {
    let calls = 0;
    const retryFetch = vi.fn<typeof fetch>(() => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(
          createJsonResponse({ error: 'rate limit' }, 429, { 'Retry-After': '1' })
        );
      }
      if (calls === 2) {
        return Promise.resolve(createJsonResponse({ error: 'server error' }, 503));
      }
      return Promise.resolve(
        createJsonResponse({
          candidates: [{ content: { parts: [{ text: '{"correctedText":"Tudo certo."}' }] } }],
        })
      );
    });

    const provider = new GeminiProvider({
      apiKey: 'demo-key',
      fetchImpl: retryFetch,
      sleepImpl: instantSleep,
      maxRetries: 2,
    });
    const okResult = await provider.revise(
      { text: 'Tudo certo', language: 'pt-BR', requestId: 'req-retry' },
      new AbortController().signal
    );
    expect(okResult.ok).toBe(true);
    expect(retryFetch).toHaveBeenCalledTimes(3);

    const invalidKeyFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        createJsonResponse(
          {
            error: {
              code: 400,
              status: 'INVALID_ARGUMENT',
              message: 'API key not valid. Please pass a valid API key.',
              details: [{ reason: 'API_KEY_INVALID' }],
            },
          },
          400
        )
      )
    );
    const invalidKeyProvider = new GeminiProvider({
      apiKey: 'bad-key',
      fetchImpl: invalidKeyFetch,
      sleepImpl: instantSleep,
    });
    const invalidKeyRes = await invalidKeyProvider.revise(
      { text: 'Oi', language: 'pt-BR', requestId: 'req-400' },
      new AbortController().signal
    );
    expect(invalidKeyRes).toEqual({
      ok: false,
      error: { code: 'API_KEY_INVALID', retryable: false },
    });
    expect(invalidKeyFetch).toHaveBeenCalledTimes(1);

    const abortFetch = vi.fn<typeof fetch>(() =>
      Promise.reject(new DOMException('Aborted', 'AbortError'))
    );
    const timeoutProvider = new GeminiProvider({
      apiKey: 'demo-key',
      fetchImpl: abortFetch,
      sleepImpl: instantSleep,
    });
    const timeoutRes = await timeoutProvider.revise(
      { text: 'Oi', language: 'pt-BR', requestId: 'req-timeout' },
      new AbortController().signal
    );
    expect(timeoutRes).toEqual({
      ok: false,
      error: { code: 'TIMEOUT', retryable: true },
    });

    const brokenJsonFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        createJsonResponse({
          candidates: [{ content: { parts: [{ text: 'not-valid-json' }] } }],
        })
      )
    );
    const brokenProvider = new GeminiProvider({
      apiKey: 'demo-key',
      fetchImpl: brokenJsonFetch,
      sleepImpl: instantSleep,
    });
    const brokenRes = await brokenProvider.revise(
      { text: 'Oi', language: 'pt-BR', requestId: 'req-broken' },
      new AbortController().signal
    );
    expect(brokenRes).toEqual({
      ok: false,
      error: { code: 'INVALID_MODEL_OUTPUT', retryable: false },
    });
  });

  it('pickBestGeminiFlashModel ignora modelos de mídia/embedding e escolhe modelo Flash ativo', () => {
    const payload = JSON.stringify({
      models: [
        { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-3.5-flash-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
      ],
    });
    expect(pickBestGeminiFlashModel(payload)).toBe('gemini-3.8-flash');
  });

  it('resolveThinkingConfigForModel minimiza latência por família e faz fallback seguro em HTTP 400 de thinkingConfig', async () => {
    expect(resolveThinkingConfigForModel('gemini-3.5-flash-lite')).toEqual({
      thinkingLevel: 'minimal',
    });
    expect(resolveThinkingConfigForModel('gemini-2.5-flash')).toEqual({
      thinkingBudget: 0,
    });
    expect(resolveThinkingConfigForModel('gemini-2.0-flash')).toBeUndefined();

    let callIndex = 0;
    const fallbackFetch = vi.fn<typeof fetch>(() => {
      callIndex += 1;
      if (callIndex === 1) {
        return Promise.resolve(
          createJsonResponse(
            { error: { status: 'INVALID_ARGUMENT', message: 'thinkingConfig not supported' } },
            400
          )
        );
      }
      return Promise.resolve(
        createJsonResponse({
          candidates: [{ content: { parts: [{ text: '{"correctedText":"Tudo certo."}' }] } }],
        })
      );
    });

    const provider = new GeminiProvider({
      apiKey: 'demo-key',
      modelId: 'gemini-3.99-custom-test',
      fetchImpl: fallbackFetch,
      sleepImpl: instantSleep,
    });
    const res = await provider.revise(
      { text: 'Tudo certo', language: 'pt-BR', requestId: 'req-nt' },
      new AbortController().signal
    );
    expect(res.ok).toBe(true);
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
    expect(resolveThinkingConfigForModel('gemini-3.99-custom-test')).toBeUndefined();
  });

  it('ChromeBuiltInProvider permanece inativo retornando PROVIDER_DISABLED', async () => {
    const stub: AIProvider = new ChromeBuiltInProvider();
    const signal = new AbortController().signal;
    expect(await stub.revise({ text: 'Oi', language: 'pt-BR', requestId: 'cb-1' }, signal)).toEqual(
      {
        ok: false,
        error: { code: 'PROVIDER_DISABLED', retryable: false },
      }
    );
    expect(await stub.testConnection(signal)).toEqual({
      ok: false,
      error: { code: 'PROVIDER_DISABLED', retryable: false },
    });
  });
});
