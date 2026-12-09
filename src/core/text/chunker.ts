import { CHUNK_TARGET_CHARS } from '@/shared/constants';

export interface TextChunk {
  readonly text: string;
  readonly separatorAfter: string;
}

interface TextSegment {
  readonly content: string;
  readonly separatorAfter: string;
}

function splitPreservingSeparators(text: string, separatorRegex: RegExp): TextSegment[] {
  const segments: TextSegment[] = [];
  const flags = separatorRegex.flags.includes('g')
    ? separatorRegex.flags
    : `${separatorRegex.flags}g`;
  const matcher = new RegExp(separatorRegex.source, flags);

  let lastIndex = 0;
  let match: RegExpExecArray | null = matcher.exec(text);
  while (match !== null) {
    const content = text.slice(lastIndex, match.index);
    const separator = match[0];
    segments.push({ content, separatorAfter: separator });
    lastIndex = match.index + separator.length;
    if (separator.length === 0) {
      matcher.lastIndex += 1;
    }
    match = matcher.exec(text);
  }

  if (lastIndex < text.length || segments.length === 0) {
    segments.push({ content: text.slice(lastIndex), separatorAfter: '' });
  }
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

function splitOversizedSegment(segment: TextSegment, maxChunkChars: number): TextChunk[] {
  if (segment.content.length <= maxChunkChars) {
    return [{ text: segment.content, separatorAfter: segment.separatorAfter }];
  }

  const lines = splitPreservingSeparators(segment.content, /\r?\n/);
  if (lines.length > 1) {
    const packed = packSegments(lines, maxChunkChars);
    return appendOuterSeparator(packed, segment.separatorAfter);
  }

  const sentences = splitPreservingSeparators(segment.content, /(?<=[.!?])[ \t]+/);
  if (sentences.length > 1) {
    const packed = packSegments(sentences, maxChunkChars);
    return appendOuterSeparator(packed, segment.separatorAfter);
  }

  return [{ text: segment.content, separatorAfter: segment.separatorAfter }];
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

export function splitTextIntoChunks(text: string, maxChunkChars = CHUNK_TARGET_CHARS): TextChunk[] {
  if (text.length <= maxChunkChars) {
    return [{ text, separatorAfter: '' }];
  }

  const paragraphs = splitPreservingSeparators(text, /\r?\n[ \t]*\r?\n/);
  const expanded: TextSegment[] = [];
  for (const paragraph of paragraphs) {
    for (const piece of splitOversizedSegment(paragraph, maxChunkChars)) {
      expanded.push({ content: piece.text, separatorAfter: piece.separatorAfter });
    }
  }

  return packSegments(expanded, maxChunkChars);
}

export function reassembleChunks(chunks: readonly TextChunk[]): string {
  return chunks.map((chunk) => `${chunk.text}${chunk.separatorAfter}`).join('');
}
