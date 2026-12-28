import { truncateExcerpt } from '@/core/text/correction-describer';

const INLINE_SPACE_CHAR_PATTERN = /[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]/;
const LEADING_INLINE_SPACE_PATTERN = /^[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]/;
const MULTI_INLINE_SPACE_PATTERN = /[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]{2,}/;
const MAX_CONTEXT_WORD_CHARS = 28;
const MAX_VISIBLE_SPACE_SYMBOLS = 4;

export const SPACE_VISIBLE_SYMBOL = '␣';

export interface IssueDisplayDiff {
  readonly original: string;
  readonly suggestion?: string;
  readonly highlightSpaces: boolean;
}

function isAnyWhitespaceChar(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

function extractPrecedingWordOnLine(sourceText: string, start: number): string {
  let cursor = Math.min(Math.max(0, start), sourceText.length);
  const end = cursor;
  while (cursor > 0 && !isAnyWhitespaceChar(sourceText[cursor - 1])) {
    cursor -= 1;
  }
  const token = sourceText.slice(cursor, end);
  if (token.length <= MAX_CONTEXT_WORD_CHARS) {
    return token;
  }
  return `…${token.slice(-(MAX_CONTEXT_WORD_CHARS - 1))}`;
}

function extractFollowingWordOnLine(sourceText: string, end: number): string {
  const start = Math.min(Math.max(0, end), sourceText.length);
  let cursor = start;
  while (cursor < sourceText.length && !isAnyWhitespaceChar(sourceText[cursor])) {
    cursor += 1;
  }
  return truncateExcerpt(sourceText.slice(start, cursor), MAX_CONTEXT_WORD_CHARS);
}

function formatSpaceRun(run: string): string {
  if (run.length <= MAX_VISIBLE_SPACE_SYMBOLS) {
    return SPACE_VISIBLE_SYMBOL.repeat(run.length);
  }
  return ` [${String(run.length)} espaços]`;
}

function visualizeWhitespaceFragment(fragment: string): string {
  if (fragment.length === 0) {
    return '';
  }
  let out = '';
  let i = 0;
  while (i < fragment.length) {
    const ch = fragment[i] ?? '';
    if (ch === '\n' || ch === '\r') {
      out += '↵';
      i += 1;
      continue;
    }
    if (INLINE_SPACE_CHAR_PATTERN.test(ch)) {
      let j = i + 1;
      while (j < fragment.length && INLINE_SPACE_CHAR_PATTERN.test(fragment[j] ?? '')) {
        j += 1;
      }
      out += formatSpaceRun(fragment.slice(i, j));
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function needsPrecedingWordContext(rawOriginal: string): boolean {
  if (rawOriginal.length === 0) {
    return false;
  }
  return rawOriginal.trim().length === 0 || LEADING_INLINE_SPACE_PATTERN.test(rawOriginal);
}

function shouldVisualizeWhitespace(rawOriginal: string): boolean {
  return needsPrecedingWordContext(rawOriginal) || MULTI_INLINE_SPACE_PATTERN.test(rawOriginal);
}

function buildContextualPair(
  beforeWord: string,
  afterWord: string,
  visualOriginal: string,
  visualSuggestion: string | undefined
): IssueDisplayDiff {
  if (beforeWord.length > 0) {
    return {
      original: `${beforeWord}${visualOriginal}`,
      ...(visualSuggestion !== undefined ? { suggestion: `${beforeWord}${visualSuggestion}` } : {}),
      highlightSpaces: true,
    };
  }
  if (afterWord.length > 0) {
    return {
      original: `${visualOriginal}${afterWord}`,
      ...(visualSuggestion !== undefined ? { suggestion: `${visualSuggestion}${afterWord}` } : {}),
      highlightSpaces: true,
    };
  }
  return {
    original: visualOriginal,
    ...(visualSuggestion !== undefined ? { suggestion: visualSuggestion } : {}),
    highlightSpaces: true,
  };
}

/**
 * Formata o par original -> sugestão para exibição em cards e painéis.
 * Quando o trecho problemático é composto por espaços desnecessários (ex.: espaços múltiplos,
 * espaço sobrando no fim/início ou espaço antes de pontuação), anexa a palavra imediatamente
 * anterior na mesma linha e torna os espaços visíveis com o marcador "␣".
 */
export function resolveIssueDisplayDiff(
  sourceText: string,
  start: number,
  end: number,
  suggestion?: string
): IssueDisplayDiff {
  const rawOriginal = sourceText.slice(start, end);
  if (!shouldVisualizeWhitespace(rawOriginal)) {
    return {
      original: rawOriginal,
      ...(suggestion !== undefined ? { suggestion } : {}),
      highlightSpaces: false,
    };
  }

  const visualOriginal = visualizeWhitespaceFragment(rawOriginal);
  const visualSuggestion =
    suggestion !== undefined ? visualizeWhitespaceFragment(suggestion) : undefined;

  if (!needsPrecedingWordContext(rawOriginal)) {
    return {
      original: visualOriginal,
      ...(visualSuggestion !== undefined ? { suggestion: visualSuggestion } : {}),
      highlightSpaces: true,
    };
  }

  const beforeWord = extractPrecedingWordOnLine(sourceText, start);
  const afterWord = beforeWord.length === 0 ? extractFollowingWordOnLine(sourceText, end) : '';
  return buildContextualPair(beforeWord, afterWord, visualOriginal, visualSuggestion);
}
