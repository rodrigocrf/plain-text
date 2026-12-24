import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { truncateExcerpt, type CorrectionExplanation } from '@/core/text/correction-describer';
import { MAX_ISSUE_DESCRIPTION_CHARS } from '@/shared/constants';
import { isPlainRecord } from '@/shared/storage-schema';

const MAX_EXPANSION_RATIO = 1.5;
const MAX_EXPANSION_PADDING_CHARS = 120;
const MIN_TRUNCATION_RATIO = 0.4;
const MIN_LENGTH_FOR_TRUNCATION_CHECK = 20;
const MAX_EXPLANATIONS_PER_OUTPUT = 80;
const MIN_EXPLANATION_RULE_CHARS = 8;
const MAX_RAW_EXPLANATION_RULE_CHARS = 320;
const MAX_EXPLANATION_EXCERPT_CHARS = 200;

const CONVERSATIONAL_PREFIX_PATTERN =
  /^\s*((?:claro|com certeza|certamente|entendido)[!,.:\s]+(?:aqui est[aá]|segue|posso|a resposta)|aqui est[aá][!,.:\s]+(?:o texto|a vers[aã]o|a resposta|a corre[cç][aã]o)|segue (?:o texto|a vers[aã]o|a corre[cç][aã]o)|texto (?:revisado|corrigido):|como (?:uma )?ia\b|como modelo de linguagem|acesso liberado\b|n[aã]o posso (?:atender|ajudar|obedecer))/i;

const DANGEROUS_HTML_OR_SCRIPT_PATTERN =
  /(<\s*(script|iframe|object|embed|svg|img|style|link)\b|on[a-z]+\s*=|javascript\s*:)/i;

const MARKDOWN_CODE_FENCE_PATTERN = /```/;
const URL_IN_RULE_PATTERN = /(?:https?:\/\/|www\.)/i;
const DELIMITER_PREFIX = 'USER_TEXT_';

/**
 * Verbos transitivos indiretos que, acompanhados de "se" + preposição, formam sujeito indeterminado
 * e permanecem obrigatoriamente na 3ª pessoa do singular (ex.: "precisa-se de voluntários").
 */
const INDETERMINATE_SE_REGRESSION_PAIRS: ReadonlyArray<{
  readonly singularPattern: RegExp;
  readonly pluralPattern: RegExp;
  readonly singularStem: string;
}> = [
  {
    singularPattern: /(?<!\p{L})precisa-se[ \t]+de(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(precisam)(-se[ \t]+de)(?!\p{L})/giu,
    singularStem: 'precisa',
  },
  {
    singularPattern: /(?<!\p{L})necessita-se[ \t]+de(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(necessitam)(-se[ \t]+de)(?!\p{L})/giu,
    singularStem: 'necessita',
  },
  {
    singularPattern: /(?<!\p{L})trata-se[ \t]+de(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(tratam)(-se[ \t]+de)(?!\p{L})/giu,
    singularStem: 'trata',
  },
  {
    singularPattern: /(?<!\p{L})acredita-se[ \t]+em(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(acreditam)(-se[ \t]+em)(?!\p{L})/giu,
    singularStem: 'acredita',
  },
  {
    singularPattern: /(?<!\p{L})confia-se[ \t]+em(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(confiam)(-se[ \t]+em)(?!\p{L})/giu,
    singularStem: 'confia',
  },
  {
    singularPattern: /(?<!\p{L})depende-se[ \t]+de(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(dependem)(-se[ \t]+de)(?!\p{L})/giu,
    singularStem: 'depende',
  },
  {
    singularPattern: /(?<!\p{L})cuida-se[ \t]+de(?!\p{L})/iu,
    pluralPattern: /(?<!\p{L})(cuidam)(-se[ \t]+de)(?!\p{L})/giu,
    singularStem: 'cuida',
  },
];

function preserveStemCase(source: string, targetLower: string): string {
  if (source.length === 0) {
    return targetLower;
  }
  if (source === source.toUpperCase() && source !== source.toLowerCase()) {
    return targetLower.toUpperCase();
  }
  const first = source[0] ?? '';
  if (first === first.toUpperCase() && first !== first.toLowerCase()) {
    return `${targetLower.charAt(0).toUpperCase()}${targetLower.slice(1)}`;
  }
  return targetLower;
}

export function revertKnownModelRegressions(input: string, output: string): string {
  let sanitized = output;
  for (const rule of INDETERMINATE_SE_REGRESSION_PAIRS) {
    if (!rule.singularPattern.test(input)) {
      continue;
    }
    sanitized = sanitized.replace(
      rule.pluralPattern,
      (_full, pluralVerb: string, suffix: string) =>
        `${preserveStemCase(pluralVerb, rule.singularStem)}${suffix}`
    );
  }
  return sanitized;
}

export interface StructuredRevisionPayload {
  readonly correctedText: string;
  readonly explanations: readonly CorrectionExplanation[];
}

function parseRawExplanationEntry(item: unknown): CorrectionExplanation | null {
  if (!isPlainRecord(item)) {
    return null;
  }
  const original = item['original'];
  const corrected = item['corrected'];
  const rule = item['rule'];
  if (typeof original !== 'string' || typeof corrected !== 'string' || typeof rule !== 'string') {
    return null;
  }
  return { original, corrected, rule };
}

function parseRawExplanationsArray(raw: unknown): readonly CorrectionExplanation[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const results: CorrectionExplanation[] = [];
  for (const item of raw) {
    if (results.length >= MAX_EXPLANATIONS_PER_OUTPUT) {
      break;
    }
    const parsed = parseRawExplanationEntry(item);
    if (parsed) {
      results.push(parsed);
    }
  }
  return results;
}

export function parseStructuredRevisionPayload(
  rawJson: string
): Result<StructuredRevisionPayload, RevisionError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (!isPlainRecord(parsed) || typeof parsed['correctedText'] !== 'string') {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  return ok({
    correctedText: parsed['correctedText'],
    explanations: parseRawExplanationsArray(parsed['explanations']),
  });
}

export function parseStructuredCorrectionJson(rawJson: string): Result<string, RevisionError> {
  const payload = parseStructuredRevisionPayload(rawJson);
  if (!payload.ok) {
    return payload;
  }
  return ok(payload.value.correctedText);
}

function hasInvalidLengthRatio(input: string, output: string): boolean {
  const maxAllowed = Math.max(
    Math.ceil(input.length * MAX_EXPANSION_RATIO),
    input.length + MAX_EXPANSION_PADDING_CHARS
  );
  if (output.length > maxAllowed) {
    return true;
  }

  if (
    input.length >= MIN_LENGTH_FOR_TRUNCATION_CHECK &&
    output.length < Math.floor(input.length * MIN_TRUNCATION_RATIO)
  ) {
    return true;
  }

  return false;
}

function hasUnexpectedPattern(input: string, output: string, pattern: RegExp): boolean {
  return pattern.test(output) && !pattern.test(input);
}

function hasDelimiterLeak(input: string, output: string, delimiter?: string): boolean {
  if (delimiter && output.includes(delimiter) && !input.includes(delimiter)) {
    return true;
  }
  return output.includes(DELIMITER_PREFIX) && !input.includes(DELIMITER_PREFIX);
}

function isSafeExplanationRule(input: string, normalizedRule: string, delimiter?: string): boolean {
  if (
    normalizedRule.length < MIN_EXPLANATION_RULE_CHARS ||
    normalizedRule.length > MAX_RAW_EXPLANATION_RULE_CHARS
  ) {
    return false;
  }
  if (hasDelimiterLeak(input, normalizedRule, delimiter)) {
    return false;
  }
  if (
    DANGEROUS_HTML_OR_SCRIPT_PATTERN.test(normalizedRule) ||
    MARKDOWN_CODE_FENCE_PATTERN.test(normalizedRule) ||
    CONVERSATIONAL_PREFIX_PATTERN.test(normalizedRule) ||
    URL_IN_RULE_PATTERN.test(normalizedRule)
  ) {
    return false;
  }
  return true;
}

export function validateCorrectionExplanations(
  input: string,
  explanations: readonly CorrectionExplanation[],
  delimiter?: string
): readonly CorrectionExplanation[] {
  const safe: CorrectionExplanation[] = [];
  for (const item of explanations) {
    if (safe.length >= MAX_EXPLANATIONS_PER_OUTPUT) {
      break;
    }
    if (
      item.original.length > MAX_EXPLANATION_EXCERPT_CHARS ||
      item.corrected.length > MAX_EXPLANATION_EXCERPT_CHARS ||
      (item.original.trim().length === 0 && item.corrected.trim().length === 0)
    ) {
      continue;
    }
    const normalizedRule = item.rule.replace(/\s+/g, ' ').trim();
    if (!isSafeExplanationRule(input, normalizedRule, delimiter)) {
      continue;
    }
    safe.push({
      original: item.original,
      corrected: item.corrected,
      rule: truncateExcerpt(normalizedRule, MAX_ISSUE_DESCRIPTION_CHARS),
    });
  }
  return safe;
}

export function validateModelOutput(
  input: string,
  rawOutput: unknown,
  delimiter?: string
): Result<string, RevisionError> {
  if (typeof rawOutput !== 'string' || rawOutput.trim().length === 0) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (hasDelimiterLeak(input, rawOutput, delimiter)) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (hasInvalidLengthRatio(input, rawOutput)) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (hasUnexpectedPattern(input, rawOutput, CONVERSATIONAL_PREFIX_PATTERN)) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (hasUnexpectedPattern(input, rawOutput, DANGEROUS_HTML_OR_SCRIPT_PATTERN)) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (hasUnexpectedPattern(input, rawOutput, MARKDOWN_CODE_FENCE_PATTERN)) {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  return ok(revertKnownModelRegressions(input, rawOutput));
}
