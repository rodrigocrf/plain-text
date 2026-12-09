import { describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/core/ai/ai-provider';
import { ChromeBuiltInProvider } from '@/providers/chrome-builtin-provider';
import { GeminiProvider } from '@/providers/gemini-provider';
import { LanguageToolProvider } from '@/providers/languagetool-provider';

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

describe('AIProvider implementations', () => {
  it('GeminiProvider envia chave no cabeçalho x-goog-api-key (nunca na URL) e valida JSON estruturado', async () => {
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
    const urlText =
      typeof calledUrl === 'string'
        ? calledUrl
        : calledUrl instanceof URL
          ? calledUrl.href
          : (calledUrl?.url ?? '');
    expect(urlText).not.toContain('demo-key-for-unit-test');
    const headers = calledInit?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('demo-key-for-unit-test');
  });

  it('GeminiProvider faz retry apenas em 429/5xx, não retenta 401 e trata timeout/JSON quebrado', async () => {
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

    const unauthorizedFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(createJsonResponse({ error: 'unauthorized' }, 401))
    );
    const unauthProvider = new GeminiProvider({
      apiKey: 'bad-key',
      fetchImpl: unauthorizedFetch,
      sleepImpl: instantSleep,
    });
    const unauthRes = await unauthProvider.revise(
      { text: 'Oi', language: 'pt-BR', requestId: 'req-401' },
      new AbortController().signal
    );
    expect(unauthRes).toEqual({
      ok: false,
      error: { code: 'API_KEY_MISSING', retryable: false },
    });
    expect(unauthorizedFetch).toHaveBeenCalledTimes(1);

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

  it('LanguageToolProvider aplica substituições não sobrepostas preservando quebras de linha e trata 429', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        createJsonResponse({
          matches: [
            { offset: 0, length: 3, replacements: [{ value: 'Nós' }] },
            { offset: 1, length: 2, replacements: [{ value: 'IGNORAR_SOBREPOSTO' }] },
            { offset: 9, length: 6, replacements: [{ value: 'amanhã' }] },
          ],
        })
      )
    );

    const provider = new LanguageToolProvider({
      fetchImpl: fetchMock,
      sleepImpl: instantSleep,
    });
    const result = await provider.revise(
      { text: 'Nos vai\n\namanha.', language: 'pt-BR', requestId: 'lt-1' },
      new AbortController().signal
    );

    expect(result).toEqual({
      ok: true,
      value: {
        correctedText: 'Nós vai\n\namanhã.',
        providerId: 'languagetool',
        correctionCount: 2,
      },
    });

    const rateLimitedProvider = new LanguageToolProvider({
      fetchImpl: vi.fn<typeof fetch>(() =>
        Promise.resolve(createJsonResponse({}, 429, { 'Retry-After': '4' }))
      ),
      sleepImpl: instantSleep,
      maxRetries: 0,
    });
    const rateRes = await rateLimitedProvider.revise(
      { text: 'Teste', language: 'pt-BR', requestId: 'lt-429' },
      new AbortController().signal
    );
    expect(rateRes).toEqual({
      ok: false,
      error: { code: 'RATE_LIMITED', retryable: true, retryAfterMs: 4_000 },
    });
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
