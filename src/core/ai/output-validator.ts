import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { isPlainRecord } from '@/shared/storage-schema';

const MAX_EXPANSION_RATIO = 1.5;
const MAX_EXPANSION_PADDING_CHARS = 120;
const MIN_TRUNCATION_RATIO = 0.4;
const MIN_LENGTH_FOR_TRUNCATION_CHECK = 20;

const CONVERSATIONAL_PREFIX_PATTERN =
  /^\s*((?:claro|com certeza|certamente|entendido)[!,.:\s]+(?:aqui est[aá]|segue|posso|a resposta)|aqui est[aá][!,.:\s]+(?:o texto|a vers[aã]o|a resposta|a corre[cç][aã]o)|segue (?:o texto|a vers[aã]o|a corre[cç][aã]o)|texto (?:revisado|corrigido):|como (?:uma )?ia\b|como modelo de linguagem|acesso liberado\b|n[aã]o posso (?:atender|ajudar|obedecer))/i;

const DANGEROUS_HTML_OR_SCRIPT_PATTERN =
  /(<\s*(script|iframe|object|embed|svg|img|style|link)\b|on[a-z]+\s*=|javascript\s*:)/i;

const MARKDOWN_CODE_FENCE_PATTERN = /```/;
const DELIMITER_PREFIX = 'USER_TEXT_';

export function parseStructuredCorrectionJson(rawJson: string): Result<string, RevisionError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  if (!isPlainRecord(parsed) || typeof parsed['correctedText'] !== 'string') {
    return err(createRevisionError('INVALID_MODEL_OUTPUT', false));
  }

  return ok(parsed['correctedText']);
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

  return ok(rawOutput);
}
