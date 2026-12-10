export interface TextDiffHunk {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

interface PositionedToken {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

const SEGMENT_PATTERN = /[\p{L}\p{N}]+|\s+|[^\s\p{L}\p{N}]+/gu;
const MAX_DP_TOKENS = 280;

function tokenizeWithOffsets(text: string): PositionedToken[] {
  const tokens: PositionedToken[] = [];
  const matcher = new RegExp(SEGMENT_PATTERN.source, SEGMENT_PATTERN.flags);
  let match: RegExpExecArray | null = matcher.exec(text);
  while (match !== null) {
    tokens.push({
      value: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
    match = matcher.exec(text);
  }
  return tokens;
}

function getCell(table: readonly (readonly number[])[], r: number, c: number): number {
  return table[r]?.[c] ?? 0;
}

function fillLcsRow(
  row: number[],
  nextRow: readonly number[],
  aTokenValue: string,
  b: readonly PositionedToken[]
): void {
  for (let j = b.length - 1; j >= 0; j -= 1) {
    if (aTokenValue === b[j]?.value) {
      row[j] = (nextRow[j + 1] ?? 0) + 1;
    } else {
      row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }
}

function buildLcsTable(a: readonly PositionedToken[], b: readonly PositionedToken[]): number[][] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));

  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = table[i];
    const nextRow = table[i + 1];
    const aToken = a[i];
    if (row && nextRow && aToken) {
      fillLcsRow(row, nextRow, aToken.value, b);
    }
  }
  return table;
}

function collectMatchedPairs(
  a: readonly PositionedToken[],
  b: readonly PositionedToken[],
  table: readonly (readonly number[])[]
): Array<readonly [number, number]> {
  const pairs: Array<readonly [number, number]> = [];
  let i = 0;
  let j = 0;

  while (i < a.length && j < b.length) {
    if (a[i]?.value === b[j]?.value) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (getCell(table, i + 1, j) >= getCell(table, i, j + 1)) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

function buildFallbackTrimmedHunk(original: string, corrected: string): TextDiffHunk[] {
  let prefix = 0;
  const minLen = Math.min(original.length, corrected.length);
  while (prefix < minLen && original[prefix] === corrected[prefix]) {
    prefix += 1;
  }

  let origEnd = original.length;
  let corrEnd = corrected.length;
  while (origEnd > prefix && corrEnd > prefix && original[origEnd - 1] === corrected[corrEnd - 1]) {
    origEnd -= 1;
    corrEnd -= 1;
  }

  return [{ start: prefix, end: origEnd, replacement: corrected.slice(prefix, corrEnd) }];
}

function hunksFromMatchedPairs(
  original: string,
  corrected: string,
  a: readonly PositionedToken[],
  b: readonly PositionedToken[],
  pairs: readonly (readonly [number, number])[]
): TextDiffHunk[] {
  const hunks: TextDiffHunk[] = [];
  let origCursor = 0;
  let corrCursor = 0;

  for (const [ai, bj] of pairs) {
    const aTok = a[ai];
    const bTok = b[bj];
    if (!aTok || !bTok) {
      continue;
    }
    if (origCursor < aTok.start || corrCursor < bTok.start) {
      hunks.push({
        start: origCursor,
        end: aTok.start,
        replacement: corrected.slice(corrCursor, bTok.start),
      });
    }
    origCursor = aTok.end;
    corrCursor = bTok.end;
  }

  if (origCursor < original.length || corrCursor < corrected.length) {
    hunks.push({
      start: origCursor,
      end: original.length,
      replacement: corrected.slice(corrCursor),
    });
  }
  return hunks;
}

export function computeTextDiffHunks(original: string, corrected: string): TextDiffHunk[] {
  if (original === corrected) {
    return [];
  }

  const a = tokenizeWithOffsets(original);
  const b = tokenizeWithOffsets(corrected);
  if (a.length === 0 || b.length === 0 || a.length > MAX_DP_TOKENS || b.length > MAX_DP_TOKENS) {
    return buildFallbackTrimmedHunk(original, corrected);
  }

  const table = buildLcsTable(a, b);
  const pairs = collectMatchedPairs(a, b, table);
  return hunksFromMatchedPairs(original, corrected, a, b, pairs);
}

export interface TextSpan {
  readonly start: number;
  readonly end: number;
}

const WORD_CHAR_PATTERN = /[\p{L}\p{N}]/u;

function isWordCharAt(text: string, index: number): boolean {
  return WORD_CHAR_PATTERN.test(text[index] ?? '');
}

function findWordBefore(text: string, pos: number): TextSpan | null {
  let cursor = Math.min(pos, text.length);
  while (cursor > 0 && !isWordCharAt(text, cursor - 1)) {
    cursor -= 1;
  }
  const end = cursor;
  while (cursor > 0 && isWordCharAt(text, cursor - 1)) {
    cursor -= 1;
  }
  return end > cursor ? { start: cursor, end } : null;
}

function findWordAfter(text: string, pos: number): TextSpan | null {
  let start = Math.min(pos, text.length);
  while (start < text.length && !isWordCharAt(text, start)) {
    start += 1;
  }
  let end = start;
  while (end < text.length && isWordCharAt(text, end)) {
    end += 1;
  }
  return end > start ? { start, end } : null;
}

function expandZeroWidthSpan(text: string, pos: number): TextSpan | null {
  if (text.length === 0) {
    return null;
  }
  return findWordBefore(text, pos) ?? findWordAfter(text, pos);
}

export function mergeTextSpans(spans: readonly TextSpan[]): TextSpan[] {
  if (spans.length <= 1) {
    return spans.filter((s) => s.end > s.start);
  }
  const sorted = [...spans]
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: TextSpan[] = [];
  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && span.start < prev.end) {
      merged[merged.length - 1] = { start: prev.start, end: Math.max(prev.end, span.end) };
    } else {
      merged.push(span);
    }
  }
  return merged;
}

export function computeErrorSpansFromDiff(original: string, corrected: string): TextSpan[] {
  const hunks = computeTextDiffHunks(original, corrected);
  const rawSpans: TextSpan[] = [];

  for (const hunk of hunks) {
    if (hunk.end > hunk.start) {
      rawSpans.push({ start: hunk.start, end: hunk.end });
    } else {
      const anchored = expandZeroWidthSpan(original, hunk.start);
      if (anchored) {
        rawSpans.push(anchored);
      }
    }
  }
  return mergeTextSpans(rawSpans);
}

function trimHighlightBounds(text: string, start: number, end: number): TextSpan | null {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s] ?? '')) {
    s += 1;
  }
  while (e > s && /\s/.test(text[e - 1] ?? '')) {
    e -= 1;
  }
  if (e > s) {
    return { start: s, end: e };
  }
  return end > start ? { start, end } : null;
}

export function computeCorrectedSpansFromDiff(original: string, corrected: string): TextSpan[] {
  const hunks = computeTextDiffHunks(original, corrected);
  const rawSpans: TextSpan[] = [];
  let delta = 0;

  for (const hunk of hunks) {
    const corrStart = hunk.start + delta;
    const corrEnd = corrStart + hunk.replacement.length;
    if (corrEnd > corrStart) {
      const trimmed = trimHighlightBounds(corrected, corrStart, corrEnd);
      if (trimmed) {
        rawSpans.push(trimmed);
      }
    } else {
      const anchored = expandZeroWidthSpan(corrected, corrStart);
      if (anchored) {
        rawSpans.push(anchored);
      }
    }
    delta += hunk.replacement.length - (hunk.end - hunk.start);
  }
  return mergeTextSpans(rawSpans);
}
