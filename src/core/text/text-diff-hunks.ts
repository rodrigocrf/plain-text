import {
  describeTextCorrection,
  truncateExcerpt,
  type CorrectionContext,
  type CorrectionExplanation,
} from '@/core/text/correction-describer';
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

const SEGMENT_PATTERN = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*|\s+|[^\s\p{L}\p{N}]+/gu;
const MAX_DP_TOKENS = 520;
const MAX_LINE_DP_COUNT = 200;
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

function tokenizeLinesWithOffsets(text: string): PositionedToken[] {
  const lines: PositionedToken[] = [];
  let start = 0;
  while (start <= text.length) {
    const nlIdx = text.indexOf('\n', start);
    const end = nlIdx < 0 ? text.length : nlIdx + 1;
    lines.push({ value: text.slice(start, end), start, end });
    if (nlIdx < 0) {
      break;
    }
    start = nlIdx + 1;
  }
  return lines;
}

function computeAlignedLineDiffHunks(original: string, corrected: string): TextDiffHunk[] | null {
  const origLines = tokenizeLinesWithOffsets(original);
  const corrLines = tokenizeLinesWithOffsets(corrected);
  if (origLines.length > MAX_LINE_DP_COUNT || corrLines.length > MAX_LINE_DP_COUNT) {
    return null;
  }
  const { prefix, suffix } = countCommonEdgeTokens(origLines, corrLines);
  const aMid = origLines.slice(prefix, origLines.length - suffix);
  const bMid = corrLines.slice(prefix, corrLines.length - suffix);
  const table = buildLcsTable(aMid, bMid);
  const midPairs = collectMatchedPairs(aMid, bMid, table);
  const allPairs = combineEdgeAndMidPairs(
    origLines.length,
    corrLines.length,
    prefix,
    suffix,
    midPairs
  );

  const rawLineHunks = hunksFromMatchedPairs(original, corrected, origLines, corrLines, allPairs);
  const refined: TextDiffHunk[] = [];
  for (const lineHunk of rawLineHunks) {
    const origSlice = original.slice(lineHunk.start, lineHunk.end);
    refined.push(
      ...shiftHunks(computeSingleBlockDiffHunks(origSlice, lineHunk.replacement), lineHunk.start)
    );
  }
  return refined;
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
    const aligned = computeAlignedLineDiffHunks(original, corrected);
    if (aligned) {
      return aligned;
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

interface ResolvedGroupData {
  readonly group: AnchoredHunkGroup;
  readonly sortedHunks: readonly TextDiffHunk[];
  readonly patchStart: number;
  readonly patchEnd: number;
  readonly firstHunkStart: number;
  readonly lastHunkEnd: number;
  readonly originalExcerpt: string;
  readonly replacement: string;
  readonly context: CorrectionContext;
}

interface ExplanationMatchCandidate {
  readonly explanationIndex: number;
  readonly score: number;
  readonly extraHunks: number;
  readonly windowLength: number;
}

const EXPLANATION_SEARCH_RADIUS_CHARS = 60;
const MAX_SHARED_EXPLANATION_WINDOW_CHARS = 48;

function applyHunksSlice(
  original: string,
  hunks: readonly TextDiffHunk[],
  winStart: number,
  winEnd: number
): string {
  let cursor = winStart;
  let result = '';
  for (const hunk of hunks) {
    if (hunk.start < cursor || hunk.end > winEnd) {
      continue;
    }
    result += original.slice(cursor, hunk.start);
    result += hunk.replacement;
    cursor = hunk.end;
  }
  result += original.slice(cursor, winEnd);
  return result;
}

function computeDeltaBeforeGroup(
  allHunks: readonly TextDiffHunk[],
  groupHunks: readonly TextDiffHunk[]
): number {
  const firstGroupHunk = groupHunks[0];
  if (!firstGroupHunk) {
    return 0;
  }
  const minIndex = allHunks.indexOf(firstGroupHunk);
  if (minIndex <= 0) {
    return 0;
  }
  let delta = 0;
  for (let i = 0; i < minIndex; i += 1) {
    const h = allHunks[i];
    if (h) {
      delta += h.replacement.length - (h.end - h.start);
    }
  }
  return delta;
}

function buildGroupContext(
  original: string,
  corrected: string,
  patchStart: number,
  patchEnd: number,
  replacement: string,
  deltaBefore: number
): CorrectionContext {
  const corrStart = patchStart + deltaBefore;
  const corrEnd = corrStart + replacement.length;
  const hasAlignedCorrected =
    corrStart >= 0 &&
    corrEnd <= corrected.length &&
    corrected.slice(corrStart, corrEnd) === replacement;

  return {
    beforeOriginal: original.slice(0, patchStart),
    afterOriginal: original.slice(patchEnd),
    ...(hasAlignedCorrected
      ? {
          beforeCorrected: corrected.slice(0, corrStart),
          afterCorrected: corrected.slice(corrEnd),
        }
      : {}),
  };
}

function isInlineSpaceChar(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t';
}

function trimOuterSpaceEdge(
  orig: string,
  repl: string,
  maxTrim: number,
  side: 'start' | 'end'
): { readonly orig: string; readonly repl: string } {
  let trimCount = 0;
  while (trimCount < maxTrim && trimCount < orig.length && trimCount < repl.length) {
    const oChar = side === 'end' ? orig[orig.length - 1 - trimCount] : orig[trimCount];
    const rChar = side === 'end' ? repl[repl.length - 1 - trimCount] : repl[trimCount];
    if (oChar !== rChar || !isInlineSpaceChar(oChar)) {
      break;
    }
    trimCount += 1;
  }
  if (trimCount === 0) {
    return { orig, repl };
  }
  return side === 'end'
    ? { orig: orig.slice(0, -trimCount), repl: repl.slice(0, -trimCount) }
    : { orig: orig.slice(trimCount), repl: repl.slice(trimCount) };
}

function trimCommonOuterSpaces(
  original: string,
  group: AnchoredHunkGroup,
  patchStart: number,
  patchEnd: number,
  replacement: string
): { readonly originalExcerpt: string; readonly replacement: string } {
  // Quando um hunk de inserção fica logo após um espaço externo ao group (ex.: "conecta-se" -> "se conecta "),
  // remove o espaço comum de borda para exibir exatamente "conecta-se" -> "se conecta".
  const afterEnd = trimOuterSpaceEdge(
    original.slice(patchStart, patchEnd),
    replacement,
    Math.max(0, patchEnd - group.end),
    'end'
  );
  const afterStart = trimOuterSpaceEdge(
    afterEnd.orig,
    afterEnd.repl,
    Math.max(0, group.start - patchStart),
    'start'
  );
  return { originalExcerpt: afterStart.orig, replacement: afterStart.repl };
}

function resolveGroupData(
  original: string,
  corrected: string,
  allHunks: readonly TextDiffHunk[],
  group: AnchoredHunkGroup
): ResolvedGroupData {
  const sortedHunks = [...group.hunks].sort((a, b) => a.start - b.start || a.end - b.end);
  const firstHunk = sortedHunks[0];
  const lastHunk = sortedHunks[sortedHunks.length - 1];
  const firstHunkStart = firstHunk?.start ?? group.start;
  const lastHunkEnd = lastHunk?.end ?? group.end;
  const patchStart = Math.min(group.start, firstHunkStart);
  const patchEnd = Math.max(group.end, lastHunkEnd);
  const rawReplacement = applyHunksSlice(original, sortedHunks, patchStart, patchEnd);
  const trimmed = trimCommonOuterSpaces(original, group, patchStart, patchEnd, rawReplacement);
  const deltaBefore = computeDeltaBeforeGroup(allHunks, sortedHunks);
  const context = buildGroupContext(
    original,
    corrected,
    patchStart,
    patchEnd,
    rawReplacement,
    deltaBefore
  );

  return {
    group,
    sortedHunks,
    patchStart,
    patchEnd,
    firstHunkStart,
    lastHunkEnd,
    originalExcerpt: trimmed.originalExcerpt,
    replacement: trimmed.replacement,
    context,
  };
}

function coversOrAdjoinsGroup(
  original: string,
  occStart: number,
  occEnd: number,
  data: ResolvedGroupData
): boolean {
  if (occStart <= data.firstHunkStart && data.lastHunkEnd <= occEnd) {
    return true;
  }
  if (data.firstHunkStart !== data.lastHunkEnd) {
    return false;
  }
  if (data.lastHunkEnd <= occStart) {
    return original.slice(data.lastHunkEnd, occStart).trim().length === 0;
  }
  if (occEnd <= data.firstHunkStart) {
    return original.slice(occEnd, data.firstHunkStart).trim().length === 0;
  }
  return false;
}

function collectWindowHunks(
  allHunks: readonly TextDiffHunk[],
  groupHunkSet: ReadonlySet<TextDiffHunk>,
  occStart: number,
  occEnd: number
): { readonly hunks: TextDiffHunk[]; readonly extraCount: number } {
  const hunks: TextDiffHunk[] = [];
  let extraCount = 0;
  for (const h of allHunks) {
    if (groupHunkSet.has(h)) {
      hunks.push(h);
      continue;
    }
    const isInside =
      h.start === h.end
        ? h.start > occStart && h.start < occEnd
        : h.start >= occStart && h.end <= occEnd;
    if (isInside) {
      hunks.push(h);
      extraCount += 1;
    }
  }
  return { hunks, extraCount };
}

function evaluateExplanationAtOccurrence(
  original: string,
  allHunks: readonly TextDiffHunk[],
  groupHunkSet: ReadonlySet<TextDiffHunk>,
  data: ResolvedGroupData,
  exp: CorrectionExplanation,
  occStart: number,
  occEnd: number
): { readonly score: number; readonly extraHunks: number; readonly windowLength: number } | null {
  if (!coversOrAdjoinsGroup(original, occStart, occEnd, data)) {
    return null;
  }
  const winStart = Math.min(occStart, data.firstHunkStart);
  const winEnd = Math.max(occEnd, data.lastHunkEnd);
  const { hunks, extraCount } = collectWindowHunks(allHunks, groupHunkSet, occStart, occEnd);
  const patched = applyHunksSlice(original, hunks, winStart, winEnd);
  if (patched.trim() !== exp.corrected.trim()) {
    return null;
  }
  const score = Math.abs(winStart - data.patchStart) + Math.abs(winEnd - data.patchEnd);
  return { score, extraHunks: extraCount, windowLength: winEnd - winStart };
}

function findBestOccurrenceForExplanation(
  original: string,
  allHunks: readonly TextDiffHunk[],
  groupHunkSet: ReadonlySet<TextDiffHunk>,
  data: ResolvedGroupData,
  exp: CorrectionExplanation,
  explanationIndex: number
): ExplanationMatchCandidate | null {
  const needle = exp.original;
  if (needle.trim().length === 0) {
    return null;
  }
  const searchStart = Math.max(0, data.patchStart - EXPLANATION_SEARCH_RADIUS_CHARS);
  const searchLimit = Math.min(original.length, data.patchEnd + EXPLANATION_SEARCH_RADIUS_CHARS);
  let cursor = original.indexOf(needle, searchStart);
  let best: ExplanationMatchCandidate | null = null;

  while (cursor !== -1 && cursor <= searchLimit) {
    const evaluated = evaluateExplanationAtOccurrence(
      original,
      allHunks,
      groupHunkSet,
      data,
      exp,
      cursor,
      cursor + needle.length
    );
    if (
      evaluated &&
      (!best ||
        evaluated.extraHunks < best.extraHunks ||
        (evaluated.extraHunks === best.extraHunks && evaluated.score < best.score))
    ) {
      best = { explanationIndex, ...evaluated };
    }
    cursor = original.indexOf(needle, cursor + 1);
  }
  return best;
}

function findBestCandidateForGroup(
  original: string,
  allHunks: readonly TextDiffHunk[],
  data: ResolvedGroupData,
  explanations: readonly CorrectionExplanation[],
  usedExplanations: ReadonlySet<number>,
  allowShared: boolean
): ExplanationMatchCandidate | null {
  const groupHunkSet = new Set(data.sortedHunks);
  let best: ExplanationMatchCandidate | null = null;

  for (let i = 0; i < explanations.length; i += 1) {
    if (usedExplanations.has(i)) {
      continue;
    }
    const exp = explanations[i];
    if (!exp) {
      continue;
    }
    const candidate = findBestOccurrenceForExplanation(
      original,
      allHunks,
      groupHunkSet,
      data,
      exp,
      i
    );
    if (!candidate) {
      continue;
    }
    const isEligible = allowShared
      ? candidate.extraHunks === 1 && candidate.windowLength <= MAX_SHARED_EXPLANATION_WINDOW_CHARS
      : candidate.extraHunks === 0;
    if (isEligible && (!best || candidate.score < best.score)) {
      best = candidate;
    }
  }
  return best;
}

function runExplanationMatchPass(
  original: string,
  allHunks: readonly TextDiffHunk[],
  resolvedGroups: readonly ResolvedGroupData[],
  explanations: readonly CorrectionExplanation[],
  matchedRules: Map<number, string>,
  usedExplanations: Set<number>,
  allowShared: boolean
): void {
  for (let gIdx = 0; gIdx < resolvedGroups.length; gIdx += 1) {
    const data = resolvedGroups[gIdx];
    if (!data || matchedRules.has(gIdx)) {
      continue;
    }
    const best = findBestCandidateForGroup(
      original,
      allHunks,
      data,
      explanations,
      usedExplanations,
      allowShared
    );
    const rule = best ? explanations[best.explanationIndex]?.rule : undefined;
    if (best && rule) {
      matchedRules.set(gIdx, rule);
      if (!allowShared) {
        usedExplanations.add(best.explanationIndex);
      }
    }
  }
}

function matchExplanationsToGroups(
  original: string,
  allHunks: readonly TextDiffHunk[],
  resolvedGroups: readonly ResolvedGroupData[],
  explanations: readonly CorrectionExplanation[]
): ReadonlyMap<number, string> {
  const matchedRules = new Map<number, string>();
  if (explanations.length === 0 || resolvedGroups.length === 0) {
    return matchedRules;
  }

  const usedExact = new Set<number>();
  runExplanationMatchPass(
    original,
    allHunks,
    resolvedGroups,
    explanations,
    matchedRules,
    usedExact,
    false
  );
  runExplanationMatchPass(
    original,
    allHunks,
    resolvedGroups,
    explanations,
    matchedRules,
    usedExact,
    true
  );
  return matchedRules;
}

function buildDescribedErrorSpan(
  data: ResolvedGroupData,
  matchedRule: string | undefined
): DescribedTextSpan {
  const rawDescription =
    matchedRule ?? describeTextCorrection(data.originalExcerpt, data.replacement, data.context);
  const description = truncateExcerpt(rawDescription, MAX_ISSUE_DESCRIPTION_CHARS);

  if (data.replacement === data.originalExcerpt) {
    return { start: data.group.start, end: data.group.end, description };
  }
  return {
    start: data.group.start,
    end: data.group.end,
    description,
    suggestion: truncateExcerpt(data.replacement, MAX_ISSUE_SUGGESTION_CHARS),
  };
}

export function computeErrorSpansFromDiff(
  original: string,
  corrected: string,
  explanations?: readonly CorrectionExplanation[]
): DescribedTextSpan[] {
  const hunks = computeTextDiffHunks(original, corrected);
  const groups: AnchoredHunkGroup[] = [];

  for (const hunk of hunks) {
    const anchor = resolveHunkAnchorSpan(original, hunk);
    if (anchor) {
      groups.push({ start: anchor.start, end: anchor.end, hunks: [hunk] });
    }
  }

  const mergedGroups = mergeAnchoredHunkGroups(groups);
  const resolvedGroups = mergedGroups.map((group) =>
    resolveGroupData(original, corrected, hunks, group)
  );
  const matchedRules = matchExplanationsToGroups(
    original,
    hunks,
    resolvedGroups,
    explanations ?? []
  );

  return resolvedGroups.map((data, idx) => buildDescribedErrorSpan(data, matchedRules.get(idx)));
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
