import type {
  AIProvider,
  ConnectionCheckOutput,
  RevisionInput,
  RevisionOutput,
} from '@/core/ai/ai-provider';
import {
  parseStructuredRevisionPayload,
  validateCorrectionExplanations,
  validateModelOutput,
} from '@/core/ai/output-validator';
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

export const DEFAULT_GEMINI_MODEL_ID = 'gemini-flash-latest';
const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_TEMPERATURE = 0;
const MIN_OUTPUT_TOKENS = 512;
const COMPACT_MIN_OUTPUT_TOKENS = 256;
const MAX_OUTPUT_TOKENS = 8192;
const COMPACT_OUTPUT_RATIO = 1.4;
const COMPACT_OUTPUT_PADDING_TOKENS = 192;
const DETAILED_OUTPUT_RATIO = 2.5;
const DETAILED_OUTPUT_PADDING_TOKENS = 512;
const THINKING_ERROR_PATTERN = /thinking/i;

const modelsRejectedThinkingConfig = new Set<string>();

export type GeminiThinkingConfig =
  { readonly thinkingLevel: 'minimal' } | { readonly thinkingBudget: 0 };

export function resolveThinkingConfigForModel(modelId: string): GeminiThinkingConfig | undefined {
  if (modelsRejectedThinkingConfig.has(modelId)) {
    return undefined;
  }
  if (/^gemini-3\./i.test(modelId)) {
    return { thinkingLevel: 'minimal' };
  }
  if (
    /^gemini-2\.5-/i.test(modelId) ||
    modelId === 'gemini-flash-latest' ||
    modelId === 'gemini-flash-lite-latest'
  ) {
    return { thinkingBudget: 0 };
  }
  return undefined;
}

function computeMaxOutputTokens(inputLength: number, includeExplanations: boolean): number {
  const ratio = includeExplanations ? DETAILED_OUTPUT_RATIO : COMPACT_OUTPUT_RATIO;
  const padding = includeExplanations
    ? DETAILED_OUTPUT_PADDING_TOKENS
    : COMPACT_OUTPUT_PADDING_TOKENS;
  const minTokens = includeExplanations ? MIN_OUTPUT_TOKENS : COMPACT_MIN_OUTPUT_TOKENS;
  const estimated = Math.ceil(inputLength * ratio) + padding;
  return Math.max(minTokens, Math.min(MAX_OUTPUT_TOKENS, estimated));
}

const PREFERRED_FLASH_MODELS: readonly string[] = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-2.0-flash',
];

const EXCLUDED_MODEL_SUBSTRINGS =
  /(?:image|tts|audio|live|vision|embedding|aqa|robotics|computer-use|veo|imagen)/i;

const KEY_ERROR_REASON_PATTERN = /(?:API_KEY_INVALID|API_KEY_NOT_FOUND|PERMISSION_DENIED)/i;

export interface GeminiProviderOptions {
  readonly apiKey: string;
  readonly modelId?: string;
  readonly onModelResolved?: (modelId: string) => Promise<void> | void;
  readonly fetchImpl?: FetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryOnRateLimit?: boolean;
}

const GEMINI_COMPACT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    correctedText: {
      type: 'STRING',
      description:
        'Texto integral revisado em português do Brasil com ortografia, acentuação, vírgulas, pontuação, concordância e semântica corrigidas.',
    },
  },
  required: ['correctedText'],
} as const;

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    correctedText: {
      type: 'STRING',
      description:
        'Texto integral revisado em português do Brasil com ortografia, acentuação, vírgulas, pontuação, concordância e semântica corrigidas.',
    },
    explanations: {
      type: 'ARRAY',
      description:
        'Lista de explicações curtas voltadas à regra gramatical, ortográfica ou de pontuação para cada correção aplicada.',
      items: {
        type: 'OBJECT',
        properties: {
          original: {
            type: 'STRING',
            description: 'Trecho mínimo exato do texto original que contém o erro.',
          },
          corrected: {
            type: 'STRING',
            description: 'Trecho correspondente após a correção.',
          },
          rule: {
            type: 'STRING',
            description:
              'Resumo breve (1 frase) da regra gramatical, ortográfica ou de pontuação que justifica a correção neste contexto.',
          },
        },
        required: ['original', 'corrected', 'rule'],
      },
    },
  },
  required: ['correctedText', 'explanations'],
} as const;

function buildGeminiPayload(
  systemInstruction: string,
  userContent: string,
  inputLength: number,
  includeExplanations: boolean,
  thinkingConfig?: GeminiThinkingConfig
): string {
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
      maxOutputTokens: computeMaxOutputTokens(inputLength, includeExplanations),
      ...(thinkingConfig ? { thinkingConfig } : {}),
      responseMimeType: 'application/json',
      responseSchema: includeExplanations ? GEMINI_RESPONSE_SCHEMA : GEMINI_COMPACT_RESPONSE_SCHEMA,
    },
  });
}

function inspectErrorReasons(bodyText: string): {
  readonly isKeyError: boolean;
  readonly isQuotaError: boolean;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { isKeyError: false, isQuotaError: false };
  }
  if (!isPlainRecord(parsed) || !isPlainRecord(parsed['error'])) {
    return { isKeyError: false, isQuotaError: false };
  }

  const errObj = parsed['error'];
  const statusStr = typeof errObj['status'] === 'string' ? errObj['status'] : '';
  const msgStr = typeof errObj['message'] === 'string' ? errObj['message'] : '';
  const serializedDetails = Array.isArray(errObj['details'])
    ? JSON.stringify(errObj['details'])
    : '';
  const combined = `${statusStr} ${msgStr} ${serializedDetails}`;

  return {
    isKeyError: KEY_ERROR_REASON_PATTERN.test(combined) || /api key not valid/i.test(msgStr),
    isQuotaError: /RESOURCE_EXHAUSTED|quota/i.test(combined),
  };
}

function mapGeminiHttpError(res: HttpJsonResponse): RevisionError {
  if (res.status === 401 || res.status === 403) {
    return createRevisionError('API_KEY_INVALID', false);
  }
  if (res.status === 429) {
    return createRevisionError('RATE_LIMITED', true, res.retryAfterMs);
  }
  const reasons = inspectErrorReasons(res.bodyText);
  if (reasons.isKeyError) {
    return createRevisionError('API_KEY_INVALID', false);
  }
  if (reasons.isQuotaError) {
    return createRevisionError('RATE_LIMITED', true, res.retryAfterMs);
  }
  if (res.status === 404) {
    return createRevisionError('MODEL_UNAVAILABLE', false);
  }
  if (res.status >= 500 && res.status <= 599) {
    return createRevisionError('PROVIDER_UNAVAILABLE', true);
  }
  return createRevisionError('PROVIDER_UNAVAILABLE', false);
}

function extractTextParts(parts: readonly unknown[]): string {
  const nonThoughtTexts: string[] = [];
  for (const part of parts) {
    if (!isPlainRecord(part)) {
      continue;
    }
    if (part['thought'] === true) {
      continue;
    }
    if (typeof part['text'] === 'string') {
      nonThoughtTexts.push(part['text']);
    }
  }
  return nonThoughtTexts.join('').trim();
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
  const combinedText = extractTextParts(parts);
  if (combinedText.length === 0) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }
  return ok(combinedText);
}

function extractGeneratableGeminiId(entry: unknown): string | null {
  if (!isPlainRecord(entry) || typeof entry['name'] !== 'string') {
    return null;
  }
  const methods = entry['supportedGenerationMethods'];
  if (!Array.isArray(methods) || !methods.includes('generateContent')) {
    return null;
  }
  const cleanId = entry['name'].replace(/^models\//, '');
  if (!cleanId.startsWith('gemini-') || EXCLUDED_MODEL_SUBSTRINGS.test(cleanId)) {
    return null;
  }
  return cleanId;
}

function parseGeneratableModelIds(bodyText: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return [];
  }
  if (!isPlainRecord(parsed) || !Array.isArray(parsed['models'])) {
    return [];
  }

  const ids: string[] = [];
  for (const entry of parsed['models']) {
    const cleanId = extractGeneratableGeminiId(entry);
    if (cleanId) {
      ids.push(cleanId);
    }
  }
  return ids;
}

export function pickBestGeminiFlashModel(bodyText: string): string | null {
  const available = parseGeneratableModelIds(bodyText);
  if (available.length === 0) {
    return null;
  }

  const availableSet = new Set(available);
  for (const preferred of PREFERRED_FLASH_MODELS) {
    if (availableSet.has(preferred)) {
      return preferred;
    }
  }

  const anyFlash = available.find((id) => /flash/i.test(id));
  return anyFlash ?? available[0] ?? null;
}

export class GeminiProvider implements AIProvider {
  public readonly id = 'gemini' as const;
  private readonly apiKey: string;
  private modelId: string;
  private readonly onModelResolved: ((modelId: string) => Promise<void> | void) | undefined;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly sleepImpl: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined;
  private readonly timeoutMs: number | undefined;
  private readonly maxRetries: number | undefined;
  private readonly retryOnRateLimit: boolean | undefined;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.apiKey;
    this.modelId = options.modelId ?? DEFAULT_GEMINI_MODEL_ID;
    this.onModelResolved = options.onModelResolved;
    this.fetchImpl = options.fetchImpl;
    this.sleepImpl = options.sleepImpl;
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries;
    this.retryOnRateLimit = options.retryOnRateLimit;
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
    readonly retryOnRateLimit?: boolean;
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
      ...(this.retryOnRateLimit !== undefined ? { retryOnRateLimit: this.retryOnRateLimit } : {}),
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

    const parsedJson = parseStructuredRevisionPayload(candidateText.value);
    if (!parsedJson.ok) {
      return parsedJson;
    }

    const validated = validateModelOutput(originalText, parsedJson.value.correctedText, delimiter);
    if (!validated.ok) {
      return validated;
    }

    const explanations = validateCorrectionExplanations(
      originalText,
      parsedJson.value.explanations,
      delimiter
    );

    return ok({
      correctedText: validated.value,
      providerId: this.id,
      correctionCount: countCorrections(originalText, validated.value),
      ...(explanations.length > 0 ? { explanations } : {}),
    });
  }

  private async callGenerateContent(
    modelId: string,
    payload: string,
    requestId: string,
    signal: AbortSignal
  ): Promise<Result<HttpJsonResponse, RevisionError>> {
    const url = `${GEMINI_API_BASE_URL}/${modelId}:generateContent`;
    return fetchWithTimeoutAndRetry(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: payload,
      },
      this.buildHttpOptions(requestId, signal)
    );
  }

  private async discoverAvailableModel(
    requestId: string,
    signal: AbortSignal
  ): Promise<Result<string, RevisionError>> {
    const httpResult = await fetchWithTimeoutAndRetry(
      GEMINI_API_BASE_URL,
      {
        method: 'GET',
        headers: {
          'x-goog-api-key': this.apiKey,
        },
      },
      this.buildHttpOptions(requestId, signal, 0)
    );

    if (!httpResult.ok) {
      return httpResult;
    }
    if (httpResult.value.status < 200 || httpResult.value.status >= 300) {
      return err(mapGeminiHttpError(httpResult.value));
    }

    const picked = pickBestGeminiFlashModel(httpResult.value.bodyText);
    if (!picked) {
      return err(createRevisionError('MODEL_UNAVAILABLE', false));
    }

    this.modelId = picked;
    await this.onModelResolved?.(picked);
    return ok(picked);
  }

  private async executeGenerateWithFallback(
    modelId: string,
    prompt: { readonly system: string; readonly user: string },
    inputLength: number,
    includeExplanations: boolean,
    requestId: string,
    signal: AbortSignal
  ): Promise<Result<HttpJsonResponse, RevisionError>> {
    const thinkingConfig = resolveThinkingConfigForModel(modelId);
    const payload = buildGeminiPayload(
      prompt.system,
      prompt.user,
      inputLength,
      includeExplanations,
      thinkingConfig
    );
    const first = await this.callGenerateContent(modelId, payload, requestId, signal);
    if (!first.ok) {
      return first;
    }

    if (
      thinkingConfig &&
      first.value.status === 400 &&
      THINKING_ERROR_PATTERN.test(first.value.bodyText)
    ) {
      modelsRejectedThinkingConfig.add(modelId);
      const fallbackPayload = buildGeminiPayload(
        prompt.system,
        prompt.user,
        inputLength,
        includeExplanations
      );
      return this.callGenerateContent(modelId, fallbackPayload, `${requestId}_nt`, signal);
    }

    return first;
  }

  public async revise(
    input: RevisionInput,
    signal: AbortSignal
  ): Promise<Result<RevisionOutput, RevisionError>> {
    const includeExplanations = input.includeExplanations !== false;
    const prompt = buildProofreadMessages(input.text, input.language, undefined, {
      includeExplanations,
    });

    let httpResult = await this.executeGenerateWithFallback(
      this.modelId,
      prompt,
      input.text.length,
      includeExplanations,
      input.requestId,
      signal
    );
    if (!httpResult.ok) {
      return httpResult;
    }

    if (httpResult.value.status === 404) {
      const discovered = await this.discoverAvailableModel(`${input.requestId}_disc`, signal);
      if (!discovered.ok) {
        return discovered;
      }
      httpResult = await this.executeGenerateWithFallback(
        discovered.value,
        prompt,
        input.text.length,
        includeExplanations,
        input.requestId,
        signal
      );
      if (!httpResult.ok) {
        return httpResult;
      }
    }

    if (httpResult.value.status < 200 || httpResult.value.status >= 300) {
      return err(mapGeminiHttpError(httpResult.value));
    }

    return this.parseValidatedOutput(input.text, httpResult.value.bodyText, prompt.delimiter);
  }

  public async testConnection(
    signal: AbortSignal
  ): Promise<Result<ConnectionCheckOutput, RevisionError>> {
    const discovered = await this.discoverAvailableModel(
      `test_${crypto.randomUUID().slice(0, 8)}`,
      signal
    );
    if (!discovered.ok) {
      return discovered;
    }
    return ok({ modelId: discovered.value });
  }
}
