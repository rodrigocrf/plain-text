import {
  getFontFamilyOption,
  normalizeFontSizePt,
  type BlockType,
  type DocumentBlock,
  type DocumentModel,
  type InlineRun,
  type TextAlign,
} from '@/core/editor/document-model';

export const PDF_PAGE_WIDTH_PT = 595.28;
export const PDF_PAGE_HEIGHT_PT = 841.89;
export const PDF_MARGIN_X_PT = 56;
export const PDF_MARGIN_TOP_PT = 56;
export const PDF_MARGIN_BOTTOM_PT = 60;
export const PDF_CONTENT_WIDTH_PT = PDF_PAGE_WIDTH_PT - PDF_MARGIN_X_PT * 2;
export const PDF_BLOCKQUOTE_INDENT_PT = 16;
export const PDF_LIST_INDENT_PT = 18;

export type PdfBaseFamily = 'sans' | 'serif' | 'mono';
export type PdfFontKey = 'F1' | 'F2' | 'F3' | 'F4';

export interface PdfFontSet {
  readonly regular: string;
  readonly bold: string;
  readonly italic: string;
  readonly boldItalic: string;
}

export const PDF_FONT_SETS: Readonly<Record<PdfBaseFamily, PdfFontSet>> = {
  sans: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
  },
  serif: {
    regular: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    boldItalic: 'Times-BoldItalic',
  },
  mono: {
    regular: 'Courier',
    bold: 'Courier-Bold',
    italic: 'Courier-Oblique',
    boldItalic: 'Courier-BoldOblique',
  },
};

const PDF_HEADING_FONT_PT: Readonly<Record<'heading1' | 'heading2' | 'heading3', number>> = {
  heading1: 20,
  heading2: 16,
  heading3: 13.5,
};

// Mapeamento dos caracteres Unicode > 0xFF presentes na tabela Windows-1252 (WinAnsiEncoding)
const WINANSI_SPECIAL_MAP: Readonly<Record<number, number>> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function resolveWinAnsiByte(code: number): number | null {
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
    return code;
  }
  if (code === 0x09) {
    return 0x20;
  }
  return WINANSI_SPECIAL_MAP[code] ?? null;
}

export function encodeWinAnsiHex(text: string): string {
  let hex = '';
  for (let i = 0; i < text.length; i += 1) {
    const byte = resolveWinAnsiByte(text.charCodeAt(i));
    if (byte !== null) {
      hex += byte.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return `<${hex}>`;
}

export function encodeUtf16BeHex(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i += 1) {
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return `<${hex}>`;
}

const NARROW_CHARS = new Set([
  'i',
  'l',
  'I',
  'j',
  't',
  'f',
  'r',
  '.',
  ',',
  ';',
  ':',
  '!',
  '|',
  "'",
  '‘',
  '’',
  'í',
  'ì',
  'î',
  'ï',
  'Í',
  '(',
  ')',
  '[',
  ']',
]);

const WIDE_CHARS = new Set(['m', 'w', 'M', 'W', 'O', 'Q', 'G', 'D', 'H', 'N', '—', '…', '%', '@']);

function estimateCharWidthRatio(ch: string, family: PdfBaseFamily, isBold: boolean): number {
  if (family === 'mono') {
    return 0.6;
  }
  const boldBoost = isBold ? 1.06 : 1;
  const serifFactor = family === 'serif' ? 0.96 : 1;
  if (ch === ' ') {
    return 0.28 * serifFactor;
  }
  if (NARROW_CHARS.has(ch)) {
    return 0.28 * boldBoost * serifFactor;
  }
  if (WIDE_CHARS.has(ch)) {
    return 0.78 * boldBoost * serifFactor;
  }
  const isUpper = ch !== ch.toLowerCase() && ch === ch.toUpperCase();
  if (isUpper) {
    return 0.66 * boldBoost * serifFactor;
  }
  return 0.52 * boldBoost * serifFactor;
}

export function measurePdfTextWidth(
  text: string,
  fontSizePt: number,
  family: PdfBaseFamily,
  isBold: boolean
): number {
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    total += estimateCharWidthRatio(text[i] ?? '', family, isBold);
  }
  return total * fontSizePt;
}

export function resolvePdfFontKey(bold: boolean, italic: boolean): PdfFontKey {
  if (bold && italic) {
    return 'F4';
  }
  if (bold) {
    return 'F2';
  }
  if (italic) {
    return 'F3';
  }
  return 'F1';
}

export interface PdfLineSegment {
  readonly text: string;
  readonly fontKey: PdfFontKey;
  readonly fontSizePt: number;
  readonly widthPt: number;
  readonly underline: boolean;
  readonly strikethrough: boolean;
}

export interface PdfLayoutLine {
  readonly xPt: number;
  readonly yPt: number;
  readonly fontSizePt: number;
  readonly align: TextAlign;
  readonly maxWidthPt: number;
  readonly isLastLineInBlock: boolean;
  readonly isBlockquote: boolean;
  readonly prefixText?: string;
  readonly prefixXPt?: number;
  readonly segments: readonly PdfLineSegment[];
}

export interface PdfPageLayout {
  readonly lines: readonly PdfLayoutLine[];
}

interface StyledWordToken {
  readonly text: string;
  readonly fontKey: PdfFontKey;
  readonly fontSizePt: number;
  readonly isBold: boolean;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly isNewline: boolean;
}

function tokenizeBlockRuns(
  runs: readonly InlineRun[],
  blockType: BlockType,
  defaultFontSizePt: number
): readonly StyledWordToken[] {
  const isHeading =
    blockType === 'heading1' || blockType === 'heading2' || blockType === 'heading3';
  const isQuote = blockType === 'blockquote';
  const tokens: StyledWordToken[] = [];

  for (const run of runs) {
    const bold = Boolean(run.bold) || isHeading;
    const italic = Boolean(run.italic) || isQuote;
    const fontKey = resolvePdfFontKey(bold, italic);
    const fontSizePt =
      run.fontSizePt !== undefined ? normalizeFontSizePt(run.fontSizePt) : defaultFontSizePt;
    const pieces = run.text.match(/\n|[^\s\n]+|[ \t]+/g) ?? [];
    for (const piece of pieces) {
      tokens.push({
        text: piece === '\t' ? '  ' : piece,
        fontKey,
        fontSizePt,
        isBold: bold,
        underline: Boolean(run.underline),
        strikethrough: Boolean(run.strikethrough),
        isNewline: piece === '\n',
      });
    }
  }
  return tokens;
}

function splitLongToken(
  token: StyledWordToken,
  family: PdfBaseFamily,
  maxWidthPt: number
): StyledWordToken[] {
  const parts: StyledWordToken[] = [];
  let current = '';
  let currentWidth = 0;

  for (let i = 0; i < token.text.length; i += 1) {
    const ch = token.text[i] ?? '';
    const chWidth = measurePdfTextWidth(ch, token.fontSizePt, family, token.isBold);
    if (current.length > 0 && currentWidth + chWidth > maxWidthPt) {
      parts.push({ ...token, text: current });
      current = ch;
      currentWidth = chWidth;
    } else {
      current += ch;
      currentWidth += chWidth;
    }
  }
  if (current.length > 0) {
    parts.push({ ...token, text: current });
  }
  return parts;
}

function trimTrailingSpaces(segments: PdfLineSegment[]): PdfLineSegment[] {
  const trimmed = [...segments];
  while (trimmed.length > 0) {
    const last = trimmed[trimmed.length - 1];
    if (!last || last.text.trim().length > 0) {
      break;
    }
    trimmed.pop();
  }
  return trimmed;
}

interface WrappedLineResult {
  readonly segments: readonly PdfLineSegment[];
  readonly isHardBreak: boolean;
}

interface WrapState {
  lines: WrappedLineResult[];
  current: PdfLineSegment[];
  currentWidth: number;
}

function flushWrappedLine(state: WrapState, isHardBreak: boolean): void {
  state.lines.push({ segments: trimTrailingSpaces(state.current), isHardBreak });
  state.current = [];
  state.currentWidth = 0;
}

function appendWrappedToken(
  state: WrapState,
  token: StyledWordToken,
  family: PdfBaseFamily,
  maxWidthPt: number
): void {
  if (token.isNewline) {
    flushWrappedLine(state, true);
    return;
  }
  const isSpace = token.text.trim().length === 0;
  if (isSpace && state.current.length === 0) {
    return;
  }
  const widthPt = measurePdfTextWidth(token.text, token.fontSizePt, family, token.isBold);
  if (!isSpace && state.current.length > 0 && state.currentWidth + widthPt > maxWidthPt) {
    flushWrappedLine(state, false);
  }
  if (!isSpace && widthPt > maxWidthPt) {
    for (const piece of splitLongToken(token, family, maxWidthPt)) {
      appendWrappedToken(state, piece, family, maxWidthPt);
    }
    return;
  }
  state.current.push({
    text: token.text,
    fontKey: token.fontKey,
    fontSizePt: token.fontSizePt,
    widthPt,
    underline: token.underline,
    strikethrough: token.strikethrough,
  });
  state.currentWidth += widthPt;
}

function wrapBlockToLines(
  block: DocumentBlock,
  fontSizePt: number,
  family: PdfBaseFamily,
  maxWidthPt: number
): WrappedLineResult[] {
  const tokens = tokenizeBlockRuns(block.runs, block.type, fontSizePt);
  if (tokens.length === 0) {
    return [{ segments: [], isHardBreak: true }];
  }

  const state: WrapState = { lines: [], current: [], currentWidth: 0 };
  for (const token of tokens) {
    appendWrappedToken(state, token, family, maxWidthPt);
  }
  if (state.current.length > 0 || state.lines.length === 0) {
    flushWrappedLine(state, true);
  }
  return state.lines;
}

interface BlockGeometry {
  readonly fontSizePt: number;
  readonly lineHeightPt: number;
  readonly spaceBeforePt: number;
  readonly spaceAfterPt: number;
  readonly indentPt: number;
  readonly prefixText?: string;
}

function resolveHeadingGeometry(blockType: 'heading1' | 'heading2' | 'heading3'): BlockGeometry {
  const fontSizePt = PDF_HEADING_FONT_PT[blockType];
  return {
    fontSizePt,
    lineHeightPt: fontSizePt * 1.32,
    spaceBeforePt: blockType === 'heading1' ? 12 : 10,
    spaceAfterPt: 6,
    indentPt: 0,
  };
}

function resolveBlockGeometry(
  blockType: BlockType,
  baseFontPt: number,
  orderedIndex: number
): BlockGeometry {
  if (blockType === 'heading1' || blockType === 'heading2' || blockType === 'heading3') {
    return resolveHeadingGeometry(blockType);
  }
  const lineHeightPt = baseFontPt * 1.5;
  if (blockType === 'blockquote') {
    return {
      fontSizePt: baseFontPt,
      lineHeightPt,
      spaceBeforePt: 4,
      spaceAfterPt: 8,
      indentPt: PDF_BLOCKQUOTE_INDENT_PT,
    };
  }
  if (blockType === 'bullet-item') {
    return {
      fontSizePt: baseFontPt,
      lineHeightPt,
      spaceBeforePt: 0,
      spaceAfterPt: 4,
      indentPt: PDF_LIST_INDENT_PT,
      prefixText: '•',
    };
  }
  if (blockType === 'ordered-item') {
    return {
      fontSizePt: baseFontPt,
      lineHeightPt,
      spaceBeforePt: 0,
      spaceAfterPt: 4,
      indentPt: PDF_LIST_INDENT_PT,
      prefixText: `${String(orderedIndex)}.`,
    };
  }
  return { fontSizePt: baseFontPt, lineHeightPt, spaceBeforePt: 0, spaceAfterPt: 8, indentPt: 0 };
}

interface PageLayoutCursor {
  readonly pages: PdfLayoutLine[][];
  currentLines: PdfLayoutLine[];
  cursorY: number;
}

function ensurePageRoom(cursor: PageLayoutCursor, neededPt: number): void {
  if (cursor.cursorY - neededPt < PDF_MARGIN_BOTTOM_PT && cursor.currentLines.length > 0) {
    cursor.currentLines = [];
    cursor.pages.push(cursor.currentLines);
    cursor.cursorY = PDF_PAGE_HEIGHT_PT - PDF_MARGIN_TOP_PT;
  }
}

function maxSegmentFontSize(segments: readonly PdfLineSegment[], fallbackPt: number): number {
  let maxPt = fallbackPt;
  for (const seg of segments) {
    if (seg.fontSizePt > maxPt) {
      maxPt = seg.fontSizePt;
    }
  }
  return maxPt;
}

function appendWrappedBlockToPages(
  cursor: PageLayoutCursor,
  block: DocumentBlock,
  geom: BlockGeometry,
  family: PdfBaseFamily
): void {
  if (cursor.currentLines.length > 0 && geom.spaceBeforePt > 0) {
    cursor.cursorY -= geom.spaceBeforePt;
  }
  const maxWidthPt = PDF_CONTENT_WIDTH_PT - geom.indentPt;
  const wrapped = wrapBlockToLines(block, geom.fontSizePt, family, maxWidthPt);

  for (let i = 0; i < wrapped.length; i += 1) {
    const wrappedLine = wrapped[i];
    if (!wrappedLine) {
      continue;
    }
    const lineFontPt = maxSegmentFontSize(wrappedLine.segments, geom.fontSizePt);
    const lineHeightPt = Math.max(geom.lineHeightPt, lineFontPt * 1.42);
    ensurePageRoom(cursor, lineHeightPt);
    const prefixProps =
      i === 0 && geom.prefixText !== undefined
        ? { prefixText: geom.prefixText, prefixXPt: PDF_MARGIN_X_PT + 2 }
        : {};
    cursor.currentLines.push({
      xPt: PDF_MARGIN_X_PT + geom.indentPt,
      yPt: cursor.cursorY - lineFontPt,
      fontSizePt: lineFontPt,
      align: block.align,
      maxWidthPt,
      isLastLineInBlock: i === wrapped.length - 1 || wrappedLine.isHardBreak,
      isBlockquote: block.type === 'blockquote',
      ...prefixProps,
      segments: wrappedLine.segments,
    });
    cursor.cursorY -= lineHeightPt;
  }
  cursor.cursorY -= geom.spaceAfterPt;
}

export function layoutDocumentForPdf(doc: DocumentModel): PdfPageLayout[] {
  const baseFontPt = normalizeFontSizePt(doc.fontSizePt);
  const pdfFamily = getFontFamilyOption(doc.fontFamily).pdfFamily;
  const firstPage: PdfLayoutLine[] = [];
  const cursor: PageLayoutCursor = {
    pages: [firstPage],
    currentLines: firstPage,
    cursorY: PDF_PAGE_HEIGHT_PT - PDF_MARGIN_TOP_PT,
  };
  let orderedIndex = 0;

  for (const block of doc.blocks) {
    orderedIndex = block.type === 'ordered-item' ? orderedIndex + 1 : 0;
    const geom = resolveBlockGeometry(block.type, baseFontPt, orderedIndex);
    appendWrappedBlockToPages(cursor, block, geom, pdfFamily);
  }

  return cursor.pages.map((lines) => ({ lines }));
}
