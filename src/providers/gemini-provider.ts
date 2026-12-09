import type { AIProvider, RevisionInput, RevisionOutput } from '@/core/ai/ai-provider';
import { parseStructuredCorrectionJson, validateModelOutput } from '@/core/ai/output-validator';
import { buildProofreadMessages } from '@/core/ai/prompt-builder';
import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { countCorrections } from '@/core/text/diff-counter';
import {
  fetchWithTimeoutAndRetry,
  type FetchLike,
  type HttpJsonResponse,
} from '@/providers/http-client';
import { isPlainRecord } from '@/shared/storage-schema';

export const GEMINI_MODEL_ID = 'gemini-2.5-flash';
const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_TEMPERATURE = 0.1;

export interface GeminiProviderOptions {
  readonly apiKey: string;
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

function buildGeminiPayload(systemInstruction: string, userContent: string): string {
  return JSON.stringify({
    system_instruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userContent }],
      },
    ],
    generationConfig: {
      temperature: GEMINI_TEMPERATURE,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          correctedText: { type: 'STRING' },
        },
        required: ['correctedText'],
      },
    },
  });
}

function mapGeminiHttpError(res: HttpJsonResponse): RevisionError {
  if (res.status === 401 || res.status === 403) {
    return createRevisionError('API_KEY_MISSING', false);
  }
  if (res.status === 429) {
    return createRevisionError('RATE_LIMITED', true, res.retryAfterMs);
  }
  if (res.status >= 500 && res.status <= 599) {
    return createRevisionError('PROVIDER_UNAVAILABLE', true);
  }
  return createRevisionError('PROVIDER_UNAVAILABLE', false);
}

function extractCandidateText(bodyText: string): Result<string, RevisionError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (!isPlainRecord(parsed) || !Array.isArray(parsed['candidates'])) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }
  const firstCandidate: unknown = parsed['candidates'][0];
  if (!isPlainRecord(firstCandidate) || !isPlainRecord(firstCandidate['content'])) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }
  const parts: unknown = firstCandidate['content']['parts'];
  if (!Array.isArray(parts) || parts.length === 0) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }
  const firstPart: unknown = parts[0];
  if (!isPlainRecord(firstPart) || typeof firstPart['text'] !== 'string') {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }
  return ok(firstPart['text']);
}

export class GeminiProvider implements AIProvider {
  public readonly id = 'gemini' as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly sleepImpl: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined;
  private readonly timeoutMs: number | undefined;
  private readonly maxRetries: number | undefined;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl;
    this.sleepImpl = options.sleepImpl;
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries;
  }

  private buildHttpOptions(
    requestId: string,
    signal: AbortSignal,
    overrideMaxRetries?: number
  ): {
    readonly requestId: string;
    readonly providerId: 'gemini';
    readonly signal: AbortSignal;
    readonly fetchImpl?: FetchLike;
    readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
    readonly timeoutMs?: number;
    readonly maxRetries?: number;
  } {
    const retries = overrideMaxRetries ?? this.maxRetries;
    return {
      requestId,
      providerId: this.id,
      signal,
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}),
      ...(this.timeoutMs !== undefined ? { timeoutMs: this.timeoutMs } : {}),
      ...(retries !== undefined ? { maxRetries: retries } : {}),
    };
  }

  private parseValidatedOutput(
    originalText: string,
    bodyText: string,
    delimiter: string
  ): Result<RevisionOutput, RevisionError> {
    const candidateText = extractCandidateText(bodyText);
    if (!candidateText.ok) {
      return candidateText;
    }

    const parsedJson = parseStructuredCorrectionJson(candidateText.value);
    if (!parsedJson.ok) {
      return parsedJson;
    }

    const validated = validateModelOutput(originalText, parsedJson.value, delimiter);
    if (!validated.ok) {
      return validated;
    }

    return ok({
      correctedText: validated.value,
      providerId: this.id,
      correctionCount: countCorrections(originalText, validated.value),
    });
  }

  public async revise(
    input: RevisionInput,
    signal: AbortSignal
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const prompt = buildProofreadMessages(input.text, input.language);
    const url = `${GEMINI_API_BASE_URL}/${GEMINI_MODEL_ID}:generateContent`;

    const httpResult = await fetchWithTimeoutAndRetry(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: buildGeminiPayload(prompt.system, prompt.user),
      },
      this.buildHttpOptions(input.requestId, signal)
    );

    if (!httpResult.ok) {
      return httpResult;
    }

    if (httpResult.value.status < 200 || httpResult.value.status >= 300) {
      return err(mapGeminiHttpError(httpResult.value));
    }

    return this.parseValidatedOutput(input.text, httpResult.value.bodyText, prompt.delimiter);
  }

  public async testConnection(signal: AbortSignal): Promise<Result<void, RevisionError>> {
    const url = `${GEMINI_API_BASE_URL}/${GEMINI_MODEL_ID}`;
    const httpResult = await fetchWithTimeoutAndRetry(
      url,
      {
        method: 'GET',
        headers: {
          'x-goog-api-key': this.apiKey,
        },
      },
      this.buildHttpOptions(`test_${crypto.randomUUID().slice(0, 8)}`, signal, 0)
    );

    if (!httpResult.ok) {
      return httpResult;
    }
    if (httpResult.value.status >= 200 && httpResult.value.status < 300) {
      return ok(undefined);
    }
    return err(mapGeminiHttpError(httpResult.value));
  }
}
