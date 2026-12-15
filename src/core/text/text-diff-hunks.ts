import { describeTextCorrection, truncateExcerpt } from '@/core/text/correction-describer';
import { MAX_ISSUE_DESCRIPTION_CHARS, MAX_ISSUE_SUGGESTION_CHARS } from '@/shared/constants';

export interface TextDiffHunk {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

export interface DescribedTextSpan {
  readonly start: number;
  readonly end: number;
  readonly description: string;
  readonly suggestion?: string;
}

interface PositionedToken {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

const SEGMENT_PATTERN = /[\p{L}\p{N}]+|\s+|[^\s\p{L}\p{N}]+/gu;
const MAX_DP_TOKENS = 280;
const WORD_CHAR_PATTERN = /[\p{L}\p{N}]/u;
const PUNCTUATION_CHAR_PATTERN = /[^\s\p{L}\p{N}]/u;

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

function countCommonEdgeTokens(
  a: readonly PositionedToken[],
  b: readonly PositionedToken[]
): { readonly prefix: number; readonly suffix: number } {
  const minLen = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < minLen && a[prefix]?.value === b[prefix]?.value) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix]?.value === b[b.length - 1 - suffix]?.value
  ) {
    suffix += 1;
  }
  return { prefix, suffix };
}

function shiftHunks(hunks: readonly TextDiffHunk[], offset: number): TextDiffHunk[] {
  if (offset === 0) {
    return [...hunks];
  }
  return hunks.map((h) => ({
    start: h.start + offset,
    end: h.end + offset,
    replacement: h.replacement,
  }));
}

function resolveSliceBounds(
  tokens: readonly PositionedToken[],
  midTokens: readonly PositionedToken[],
  prefix: number
): TextSpan {
  const firstMid = midTokens[0];
  const lastMid = midTokens[midTokens.length - 1];
  if (firstMid && lastMid) {
    return { start: firstMid.start, end: lastMid.end };
  }
  const anchor = prefix > 0 ? (tokens[prefix - 1]?.end ?? 0) : 0;
  return { start: anchor, end: anchor };
}

function combineEdgeAndMidPairs(
  aLength: number,
  bLength: number,
  prefix: number,
  suffix: number,
  midPairs: readonly (readonly [number, number])[]
): Array<readonly [number, number]> {
  const allPairs: Array<readonly [number, number]> = [];
  for (let i = 0; i < prefix; i += 1) {
    allPairs.push([i, i]);
  }
  for (const [ai, bj] of midPairs) {
    allPairs.push([prefix + ai, prefix + bj]);
  }
  for (let s = suffix; s > 0; s -= 1) {
    allPairs.push([aLength - s, bLength - s]);
  }
  return allPairs;
}

function computeSingleBlockDiffHunks(original: string, corrected: string): TextDiffHunk[] {
  if (original === corrected) {
    return [];
  }

  const a = tokenizeWithOffsets(original);
  const b = tokenizeWithOffsets(corrected);
  if (a.length === 0 || b.length === 0) {
    return buildFallbackTrimmedHunk(original, corrected);
  }

  const { prefix, suffix } = countCommonEdgeTokens(a, b);
  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  if (aMid.length > MAX_DP_TOKENS || bMid.length > MAX_DP_TOKENS) {
    const origBounds = resolveSliceBounds(a, aMid, prefix);
    const corrBounds = resolveSliceBounds(b, bMid, prefix);
    const sliceHunks = buildFallbackTrimmedHunk(
      original.slice(origBounds.start, origBounds.end),
      corrected.slice(corrBounds.start, corrBounds.end)
    );
    return shiftHunks(sliceHunks, origBounds.start);
  }

  const table = buildLcsTable(aMid, bMid);
  const midPairs = collectMatchedPairs(aMid, bMid, table);
  const allPairs = combineEdgeAndMidPairs(a.length, b.length, prefix, suffix, midPairs);
  return hunksFromMatchedPairs(original, corrected, a, b, allPairs);
}

export function computeTextDiffHunks(original: string, corrected: string): TextDiffHunk[] {
  if (original === corrected) {
    return [];
  }

  if (original.includes('\n') && corrected.includes('\n')) {
    const origLines = original.split('\n');
    const corrLines = corrected.split('\n');
    if (origLines.length === corrLines.length) {
      const combined: TextDiffHunk[] = [];
      let offset = 0;
      for (let i = 0; i < origLines.length; i += 1) {
        const origLine = origLines[i] ?? '';
        const corrLine = corrLines[i] ?? '';
        if (origLine !== corrLine) {
          combined.push(...shiftHunks(computeSingleBlockDiffHunks(origLine, corrLine), offset));
        }
        offset += origLine.length + 1;
      }
      return combined;
    }
  }

  return computeSingleBlockDiffHunks(original, corrected);
}

export interface TextSpan {
  readonly start: number;
  readonly end: number;
}

function isWordCharAt(text: string, index: number): boolean {
  return WORD_CHAR_PATTERN.test(text[index] ?? '');
}

function isPunctuationCharAt(text: string, index: number): boolean {
  return PUNCTUATION_CHAR_PATTERN.test(text[index] ?? '');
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

function expandPunctuationSpan(text: string, start: number, end: number): TextSpan {
  // Expande pontuação colada a uma palavra (ex.: "paralelos," ou "sistema,") para visibilidade clara
  let scanLeft = start;
  while (scanLeft > 0 && isPunctuationCharAt(text, scanLeft - 1)) {
    scanLeft -= 1;
  }
  if (scanLeft > 0 && isWordCharAt(text, scanLeft - 1)) {
    const prevWord = findWordBefore(text, scanLeft);
    if (prevWord) {
      return { start: prevWord.start, end };
    }
  }
  if (end < text.length && isWordCharAt(text, end)) {
    const nextWord = findWordAfter(text, end);
    if (nextWord) {
      return { start, end: nextWord.end };
    }
  }
  return { start, end };
}

function expandSpaceBeforePunctuation(text: string, start: number, end: number): TextSpan {
  if (end >= text.length || !isPunctuationCharAt(text, end)) {
    return { start, end };
  }
  let scanRight = end;
  while (scanRight < text.length && isPunctuationCharAt(text, scanRight)) {
    scanRight += 1;
  }
  return { start, end: scanRight };
}

function expandNarrowSymbolSpan(text: string, start: number, end: number): TextSpan {
  const slice = text.slice(start, end);
  if (WORD_CHAR_PATTERN.test(slice)) {
    return { start, end };
  }
  if (PUNCTUATION_CHAR_PATTERN.test(slice)) {
    return expandPunctuationSpan(text, start, end);
  }
  if (slice.trim().length === 0) {
    return expandSpaceBeforePunctuation(text, start, end);
  }
  return { start, end };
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

interface AnchoredHunkGroup {
  readonly start: number;
  readonly end: number;
  readonly hunks: TextDiffHunk[];
}

function resolveHunkAnchorSpan(original: string, hunk: TextDiffHunk): TextSpan | null {
  if (hunk.end > hunk.start) {
    return expandNarrowSymbolSpan(original, hunk.start, hunk.end);
  }
  return expandZeroWidthSpan(original, hunk.start);
}

function mergeAnchoredHunkGroups(groups: readonly AnchoredHunkGroup[]): AnchoredHunkGroup[] {
  const sorted = [...groups]
    .filter((g) => g.end > g.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: AnchoredHunkGroup[] = [];
  for (const group of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && group.start < prev.end) {
      merged[merged.length - 1] = {
        start: prev.start,
        end: Math.max(prev.end, group.end),
        hunks: [...prev.hunks, ...group.hunks],
      };
    } else {
      merged.push({ start: group.start, end: group.end, hunks: [...group.hunks] });
    }
  }
  return merged;
}

function buildDescribedErrorSpan(original: string, group: AnchoredHunkGroup): DescribedTextSpan {
  const sortedHunks = [...group.hunks].sort((a, b) => a.start - b.start || a.end - b.end);
  let patchStart = group.start;
  let patchEnd = group.end;
  for (const hunk of sortedHunks) {
    if (hunk.start < patchStart) {
      patchStart = hunk.start;
    }
    if (hunk.end > patchEnd) {
      patchEnd = hunk.end;
    }
  }

  let cursor = patchStart;
  let replacement = '';
  for (const hunk of sortedHunks) {
    if (hunk.start < cursor) {
      continue;
    }
    replacement += original.slice(cursor, hunk.start);
    replacement += hunk.replacement;
    cursor = hunk.end;
  }
  replacement += original.slice(cursor, patchEnd);

  const originalExcerpt = original.slice(patchStart, patchEnd);
  const description = truncateExcerpt(
    describeTextCorrection(originalExcerpt, replacement),
    MAX_ISSUE_DESCRIPTION_CHARS
  );
  if (replacement === originalExcerpt) {
    return { start: group.start, end: group.end, description };
  }
  return {
    start: group.start,
    end: group.end,
    description,
    suggestion: truncateExcerpt(replacement, MAX_ISSUE_SUGGESTION_CHARS),
  };
}

export function computeErrorSpansFromDiff(
  original: string,
  corrected: string
): DescribedTextSpan[] {
  const hunks = computeTextDiffHunks(original, corrected);
  const groups: AnchoredHunkGroup[] = [];

  for (const hunk of hunks) {
    const anchor = resolveHunkAnchorSpan(original, hunk);
    if (anchor) {
      groups.push({ start: anchor.start, end: anchor.end, hunks: [hunk] });
    }
  }

  return mergeAnchoredHunkGroups(groups).map((group) => buildDescribedErrorSpan(original, group));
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
    return expandNarrowSymbolSpan(text, s, e);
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
