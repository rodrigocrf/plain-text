import type { SpellcheckWordSpan } from '@/shared/messages';

const INVISIBLE_FORMAT_CHARS_PATTERN = /[\u200B\uFEFF]/g;
const SPECIAL_SPACE_CHARS_PATTERN = /[\u00A0\u2007\u202F]/g;
const CRLF_OR_CR_PATTERN = /\r\n?/g;

export interface PreparedAnalysisText {
  readonly rawText: string;
  readonly analysisText: string;
  readonly rawIndexByAnalysisChar: readonly number[] | null;
}

/**
 * Normaliza diferenças invisíveis entre sites/editores (ex.: \u200B do Lexical no WhatsApp Web,
 * \u00A0/&nbsp; em contenteditable, \r\n em textarea) para comparação estável e análise uniforme.
 */
export function normalizeComparableText(text: string): string {
  return text
    .replace(INVISIBLE_FORMAT_CHARS_PATTERN, '')
    .replace(CRLF_OR_CR_PATTERN, '\n')
    .replace(SPECIAL_SPACE_CHARS_PATTERN, ' ');
}

function isInvisibleFormatChar(code: number): boolean {
  return code === 0x200b || code === 0xfeff;
}

function isSpecialSpaceChar(code: number): boolean {
  return code === 0x00a0 || code === 0x2007 || code === 0x202f;
}

function hasCharsToStripOrCollapse(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (isInvisibleFormatChar(code) || code === 0x0d) {
      return true;
    }
  }
  return false;
}

/**
 * Produz texto canônico para spellcheck/IA mantendo o mapa exato de offsets
 * de volta para o texto bruto do DOM (para posicionamento preciso dos sublinhados).
 */
export function prepareTextForAnalysis(rawText: string): PreparedAnalysisText {
  if (!hasCharsToStripOrCollapse(rawText)) {
    const analysisText = SPECIAL_SPACE_CHARS_PATTERN.test(rawText)
      ? rawText.replace(SPECIAL_SPACE_CHARS_PATTERN, ' ')
      : rawText;
    return { rawText, analysisText, rawIndexByAnalysisChar: null };
  }

  const chars: string[] = [];
  const rawIndexByAnalysisChar: number[] = [];

  for (let i = 0; i < rawText.length; i += 1) {
    const code = rawText.charCodeAt(i);
    if (isInvisibleFormatChar(code)) {
      continue;
    }
    if (code === 0x0d) {
      if (rawText.charCodeAt(i + 1) === 0x0a) {
        continue;
      }
      chars.push('\n');
      rawIndexByAnalysisChar.push(i);
      continue;
    }
    chars.push(isSpecialSpaceChar(code) ? ' ' : (rawText[i] ?? ''));
    rawIndexByAnalysisChar.push(i);
  }

  return {
    rawText,
    analysisText: chars.join(''),
    rawIndexByAnalysisChar,
  };
}

function mapSpanOffsetToRaw(
  prepared: PreparedAnalysisText,
  span: SpellcheckWordSpan
): SpellcheckWordSpan | null {
  const map = prepared.rawIndexByAnalysisChar;
  const maxAnalysisLen = prepared.analysisText.length;
  if (span.start < 0 || span.end <= span.start || span.end > maxAnalysisLen) {
    return null;
  }
  if (!map) {
    return span;
  }

  const rawStart = map[span.start];
  const rawLastChar = map[span.end - 1];
  if (rawStart === undefined || rawLastChar === undefined) {
    return null;
  }
  return {
    start: rawStart,
    end: rawLastChar + 1,
    ...(span.description !== undefined ? { description: span.description } : {}),
    ...(span.suggestion !== undefined ? { suggestion: span.suggestion } : {}),
  };
}

export function mapAnalysisSpansToRaw(
  prepared: PreparedAnalysisText,
  spans: readonly SpellcheckWordSpan[]
): readonly SpellcheckWordSpan[] {
  if (!prepared.rawIndexByAnalysisChar) {
    return spans;
  }
  const mapped: SpellcheckWordSpan[] = [];
  for (const span of spans) {
    const converted = mapSpanOffsetToRaw(prepared, span);
    if (converted) {
      mapped.push(converted);
    }
  }
  return mapped;
}
