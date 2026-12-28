import { CHUNK_TARGET_CHARS } from '@/shared/constants';

export interface TextChunk {
  readonly text: string;
  readonly separatorAfter: string;
}

interface TextSegment {
  readonly content: string;
  readonly separatorAfter: string;
}

const PARAGRAPH_SEPARATOR_PATTERN = /\r?\n[ \t]*\r?\n/g;
const LINE_SEPARATOR_PATTERN = /\r?\n/g;
const SENTENCE_BOUNDARY_PATTERN = /([.!?…]+)(["'”’)\]]*)([ \t]+)/g;
const TRAILING_WORD_BEFORE_DOT_PATTERN = /([\p{L}\p{N}]+)$/u;
const NUMBER_ONLY_PATTERN = /^\d+$/;

const PORTUGUESE_ABBREVIATIONS = new Set([
  'sr',
  'sra',
  'sras',
  'srs',
  'dr',
  'dra',
  'drs',
  'dras',
  'prof',
  'profa',
  'ex',
  'etc',
  'obs',
  'pág',
  'pag',
  'págs',
  'pags',
  'tel',
  'cel',
  'art',
  'inc',
  'núm',
  'num',
  'av',
  'doc',
  'docs',
  'dept',
  'depto',
  'ltda',
  'fig',
  'vol',
  'cap',
  'ref',
  'att',
  'eg',
  'ie',
]);

function isAbbreviationDot(text: string, dotIndex: number): boolean {
  const prefix = text.slice(0, dotIndex);
  const wordMatch = TRAILING_WORD_BEFORE_DOT_PATTERN.exec(prefix);
  const word = wordMatch?.[1];
  if (!word) {
    return false;
  }
  const lower = word.toLowerCase();
  if (PORTUGUESE_ABBREVIATIONS.has(lower)) {
    return true;
  }
  if (word.length === 1 && !NUMBER_ONLY_PATTERN.test(word)) {
    return true;
  }
  return NUMBER_ONLY_PATTERN.test(word) && /(?:^|\n)[ \t]*\d+$/.test(prefix);
}

function splitPreservingSentences(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  SENTENCE_BOUNDARY_PATTERN.lastIndex = 0;

  let lastIndex = 0;
  let match: RegExpExecArray | null = SENTENCE_BOUNDARY_PATTERN.exec(text);
  while (match !== null) {
    const punctuation = match[1] ?? '';
    const closing = match[2] ?? '';
    const whitespace = match[3] ?? '';
    const isSingleDot = punctuation === '.' && closing.length === 0;
    if (!isSingleDot || !isAbbreviationDot(text, match.index)) {
      const sentenceEnd = match.index + punctuation.length + closing.length;
      segments.push({
        content: text.slice(lastIndex, sentenceEnd),
        separatorAfter: whitespace,
      });
      lastIndex = match.index + match[0].length;
    }
    match = SENTENCE_BOUNDARY_PATTERN.exec(text);
  }

  if (lastIndex < text.length || segments.length === 0) {
    segments.push({ content: text.slice(lastIndex), separatorAfter: '' });
  }
  SENTENCE_BOUNDARY_PATTERN.lastIndex = 0;
  return segments;
}

function splitPreservingSeparators(text: string, separatorRegex: RegExp): TextSegment[] {
  const segments: TextSegment[] = [];
  separatorRegex.lastIndex = 0;

  let lastIndex = 0;
  let match: RegExpExecArray | null = separatorRegex.exec(text);
  while (match !== null) {
    const content = text.slice(lastIndex, match.index);
    const separator = match[0];
    segments.push({ content, separatorAfter: separator });
    lastIndex = match.index + separator.length;
    if (separator.length === 0) {
      separatorRegex.lastIndex += 1;
    }
    match = separatorRegex.exec(text);
  }

  if (lastIndex < text.length || segments.length === 0) {
    segments.push({ content: text.slice(lastIndex), separatorAfter: '' });
  }
  separatorRegex.lastIndex = 0;
  return segments;
}

function packSegments(segments: readonly TextSegment[], maxChunkChars: number): TextChunk[] {
  const chunks: TextChunk[] = [];
  let currentText = '';
  let currentSeparator = '';

  for (const seg of segments) {
    const candidate =
      currentText.length === 0 ? seg.content : `${currentText}${currentSeparator}${seg.content}`;

    if (currentText.length > 0 && candidate.length > maxChunkChars) {
      chunks.push({ text: currentText, separatorAfter: currentSeparator });
      currentText = seg.content;
      currentSeparator = seg.separatorAfter;
    } else {
      currentText = candidate;
      currentSeparator = seg.separatorAfter;
    }
  }

  if (currentText.length > 0 || currentSeparator.length > 0) {
    chunks.push({ text: currentText, separatorAfter: currentSeparator });
  }
  return chunks;
}

function splitByWordsOrChars(text: string, maxChunkChars: number): TextSegment[] {
  const segments: TextSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const remaining = text.length - cursor;
    if (remaining <= maxChunkChars) {
      segments.push({ content: text.slice(cursor), separatorAfter: '' });
      break;
    }

    const windowEnd = cursor + maxChunkChars;
    let splitAt = -1;
    for (let i = windowEnd; i > cursor; i -= 1) {
      if (text[i] === ' ' || text[i] === '\t') {
        splitAt = i;
        break;
      }
    }

    if (splitAt > cursor) {
      let sepEnd = splitAt + 1;
      while (sepEnd < text.length && (text[sepEnd] === ' ' || text[sepEnd] === '\t')) {
        sepEnd += 1;
      }
      segments.push({
        content: text.slice(cursor, splitAt),
        separatorAfter: text.slice(splitAt, sepEnd),
      });
      cursor = sepEnd;
    } else {
      segments.push({
        content: text.slice(cursor, windowEnd),
        separatorAfter: '',
      });
      cursor = windowEnd;
    }
  }

  return segments;
}

function splitSegmentFallback(segment: TextSegment, maxChunkChars: number): TextChunk[] {
  const fallbackPieces = splitByWordsOrChars(segment.content, maxChunkChars);
  const packed = packSegments(fallbackPieces, maxChunkChars);
  return appendOuterSeparator(packed, segment.separatorAfter);
}

function normalizeOversizedChunks(
  chunks: readonly TextChunk[],
  maxChunkChars: number
): TextChunk[] {
  const normalized: TextChunk[] = [];
  for (const chunk of chunks) {
    if (chunk.text.length <= maxChunkChars) {
      normalized.push(chunk);
      continue;
    }
    normalized.push(
      ...splitSegmentFallback(
        { content: chunk.text, separatorAfter: chunk.separatorAfter },
        maxChunkChars
      )
    );
  }
  return normalized;
}

function splitOversizedSegment(segment: TextSegment, maxChunkChars: number): TextChunk[] {
  if (segment.content.length <= maxChunkChars) {
    return [{ text: segment.content, separatorAfter: segment.separatorAfter }];
  }

  const lines = splitPreservingSeparators(segment.content, LINE_SEPARATOR_PATTERN);
  if (lines.length > 1) {
    const packed = packSegments(lines, maxChunkChars);
    return normalizeOversizedChunks(
      appendOuterSeparator(packed, segment.separatorAfter),
      maxChunkChars
    );
  }

  const sentences = splitPreservingSentences(segment.content);
  if (sentences.length > 1) {
    const packed = packSegments(sentences, maxChunkChars);
    return normalizeOversizedChunks(
      appendOuterSeparator(packed, segment.separatorAfter),
      maxChunkChars
    );
  }

  return splitSegmentFallback(segment, maxChunkChars);
}

function appendOuterSeparator(chunks: readonly TextChunk[], outerSeparator: string): TextChunk[] {
  if (chunks.length === 0 || outerSeparator.length === 0) {
    return [...chunks];
  }
  const last = chunks[chunks.length - 1];
  if (!last) {
    return [...chunks];
  }
  return [
    ...chunks.slice(0, -1),
    { text: last.text, separatorAfter: `${last.separatorAfter}${outerSeparator}` },
  ];
}

export function splitIntoParagraphs(text: string): TextChunk[] {
  return splitPreservingSeparators(text, PARAGRAPH_SEPARATOR_PATTERN).map((seg) => ({
    text: seg.content,
    separatorAfter: seg.separatorAfter,
  }));
}

export function splitIntoLines(text: string): TextChunk[] {
  return splitPreservingSeparators(text, LINE_SEPARATOR_PATTERN).map((seg) => ({
    text: seg.content,
    separatorAfter: seg.separatorAfter,
  }));
}

export function splitIntoSentences(text: string): TextChunk[] {
  return splitPreservingSentences(text).map((seg) => ({
    text: seg.content,
    separatorAfter: seg.separatorAfter,
  }));
}

export function splitIntoCacheableUnits(
  text: string,
  maxChunkChars = CHUNK_TARGET_CHARS
): TextChunk[] {
  const paragraphs = splitPreservingSeparators(text, PARAGRAPH_SEPARATOR_PATTERN);
  const units: TextChunk[] = [];
  for (const paragraph of paragraphs) {
    for (const piece of splitOversizedSegment(paragraph, maxChunkChars)) {
      units.push(piece);
    }
  }
  return units;
}

export function packTextChunks(
  chunks: readonly TextChunk[],
  maxChunkChars = CHUNK_TARGET_CHARS
): TextChunk[] {
  return packSegments(
    chunks.map((chunk) => ({ content: chunk.text, separatorAfter: chunk.separatorAfter })),
    maxChunkChars
  );
}

export function splitTextIntoChunks(text: string, maxChunkChars = CHUNK_TARGET_CHARS): TextChunk[] {
  if (text.length <= maxChunkChars) {
    return [{ text, separatorAfter: '' }];
  }

  const units = splitIntoCacheableUnits(text, maxChunkChars);
  return packTextChunks(units, maxChunkChars);
}

export function splitTextIntoRevisionBatches(text: string, maxBatchChars: number): TextChunk[] {
  if (text.length <= maxBatchChars) {
    return [{ text, separatorAfter: '' }];
  }

  const units = splitIntoCacheableUnits(text, maxBatchChars);
  return packTextChunks(units, maxBatchChars);
}

export function reassembleChunks(chunks: readonly TextChunk[]): string {
  return chunks.map((chunk) => `${chunk.text}${chunk.separatorAfter}`).join('');
}
