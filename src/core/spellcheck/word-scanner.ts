import type { SpellChecker } from '@/core/spellcheck/hunspell-checker';
import type { SpellcheckWordSpan } from '@/shared/messages';

const IGNORED_SPAN_PATTERN =
  /https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[@#][\p{L}\p{N}_-]+|\b[\p{L}\p{N}]+\.(?:com|org|net|gov|edu|io|dev|br|app|ai)\b/giu;

const WORD_TOKEN_PATTERN = /[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu;
const HAS_DIGIT_PATTERN = /\d/;
const UPPERCASE_ACRONYM_PATTERN = /^[\p{Lu}]{2,6}$/u;
const MAX_ISSUES_PER_CHECK = 150;

interface TextRange {
  readonly start: number;
  readonly end: number;
}

function collectIgnoredRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  const matcher = new RegExp(IGNORED_SPAN_PATTERN.source, IGNORED_SPAN_PATTERN.flags);
  let match = matcher.exec(text);
  while (match !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
    match = matcher.exec(text);
  }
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

  const before = text.slice(0, start);
  const trimmedBefore = before.trimEnd();
  if (trimmedBefore.length === 0) {
    return false;
  }
  const lastChar = trimmedBefore[trimmedBefore.length - 1] ?? '';
  return !/[.!?:;\n\r([{"'“‘—–-]/.test(lastChar);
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
  const matcher = new RegExp(WORD_TOKEN_PATTERN.source, WORD_TOKEN_PATTERN.flags);

  let match = matcher.exec(text);
  while (match !== null) {
    const token = match[0];
    const start = match.index;
    const end = start + token.length;

    if (
      !isInsideRanges(start, end, ignoredRanges) &&
      !shouldSkipToken(text, token, start) &&
      !checker.isWordCorrect(token)
    ) {
      issues.push({ start, end });
      if (issues.length >= MAX_ISSUES_PER_CHECK) {
        break;
      }
    }
    match = matcher.exec(text);
  }

  return issues;
}
