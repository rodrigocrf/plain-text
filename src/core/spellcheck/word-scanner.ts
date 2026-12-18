import type { SpellChecker } from '@/core/spellcheck/hunspell-checker';
import type { SpellcheckWordSpan } from '@/shared/messages';

export const SPELLING_ISSUE_DESCRIPTION =
  'Palavra não reconhecida na ortografia oficial do português; verifique a grafia ou acentuação.';

const IGNORED_SPAN_PATTERN =
  /https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[@#][\p{L}\p{N}_-]+|\b[\p{L}\p{N}]+\.(?:com|org|net|gov|edu|io|dev|br|app|ai)\b/giu;

const WORD_TOKEN_PATTERN = /[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu;
const HAS_DIGIT_PATTERN = /\d/;
const UPPERCASE_ACRONYM_PATTERN = /^[\p{Lu}]{2,6}$/u;
const SENTENCE_BOUNDARY_CHAR_PATTERN = /[.!?:;\n\r([{"'“‘—–-]/;
const WHITESPACE_CHAR_PATTERN = /\s/;
const MAX_ISSUES_PER_CHECK = 150;

interface TextRange {
  readonly start: number;
  readonly end: number;
}

function collectIgnoredRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  IGNORED_SPAN_PATTERN.lastIndex = 0;
  let match = IGNORED_SPAN_PATTERN.exec(text);
  while (match !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) {
      IGNORED_SPAN_PATTERN.lastIndex += 1;
    }
    match = IGNORED_SPAN_PATTERN.exec(text);
  }
  IGNORED_SPAN_PATTERN.lastIndex = 0;
  return ranges;
}

function isInsideRanges(start: number, end: number, ranges: readonly TextRange[]): boolean {
  for (const range of ranges) {
    if (start >= range.start && end <= range.end) {
      return true;
    }
  }
  return false;
}

function findPreviousNonWhitespaceChar(text: string, start: number): string | null {
  let idx = start - 1;
  while (idx >= 0) {
    const ch = text[idx] ?? '';
    if (!WHITESPACE_CHAR_PATTERN.test(ch)) {
      return ch;
    }
    idx -= 1;
  }
  return null;
}

function isMidSentenceProperNoun(text: string, token: string, start: number): boolean {
  if (start === 0 || token.length < 2) {
    return false;
  }
  const firstChar = token[0] ?? '';
  const rest = token.slice(1);
  const isTitleCase =
    firstChar === firstChar.toUpperCase() &&
    firstChar !== firstChar.toLowerCase() &&
    rest === rest.toLowerCase();
  if (!isTitleCase) {
    return false;
  }

  const prevChar = findPreviousNonWhitespaceChar(text, start);
  return prevChar !== null && !SENTENCE_BOUNDARY_CHAR_PATTERN.test(prevChar);
}

function shouldSkipToken(text: string, token: string, start: number): boolean {
  if (token.length <= 1) {
    return true;
  }
  if (HAS_DIGIT_PATTERN.test(token)) {
    return true;
  }
  if (UPPERCASE_ACRONYM_PATTERN.test(token)) {
    return true;
  }
  return isMidSentenceProperNoun(text, token, start);
}

export function findMisspelledWordSpans(text: string, checker: SpellChecker): SpellcheckWordSpan[] {
  if (text.trim().length === 0) {
    return [];
  }

  const ignoredRanges = collectIgnoredRanges(text);
  const issues: SpellcheckWordSpan[] = [];
  WORD_TOKEN_PATTERN.lastIndex = 0;

  let match = WORD_TOKEN_PATTERN.exec(text);
  while (match !== null) {
    const token = match[0];
    const start = match.index;
    const end = start + token.length;

    if (
      !isInsideRanges(start, end, ignoredRanges) &&
      !shouldSkipToken(text, token, start) &&
      !checker.isWordCorrect(token)
    ) {
      issues.push({ start, end, description: SPELLING_ISSUE_DESCRIPTION });
      if (issues.length >= MAX_ISSUES_PER_CHECK) {
        break;
      }
    }
    if (token.length === 0) {
      WORD_TOKEN_PATTERN.lastIndex += 1;
    }
    match = WORD_TOKEN_PATTERN.exec(text);
  }
  WORD_TOKEN_PATTERN.lastIndex = 0;

  return issues;
}
