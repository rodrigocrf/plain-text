export type TextAlign = 'left' | 'center' | 'right' | 'justify';

export type BlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'blockquote'
  | 'bullet-item'
  | 'ordered-item';

export type EditorFontFamily =
  | 'system'
  | 'arial'
  | 'calibri'
  | 'verdana'
  | 'georgia'
  | 'times'
  | 'garamond'
  | 'courier'
  | 'consolas';

export type ExportFormat = 'pdf' | 'docx' | 'txt' | 'md' | 'html';

export interface FontFamilyOption {
  readonly id: EditorFontFamily;
  readonly label: string;
  readonly cssStack: string;
  readonly docxName: string;
  readonly pdfFamily: 'sans' | 'serif' | 'mono';
}

export const DEFAULT_FONT_FAMILY: EditorFontFamily = 'system';
export const DEFAULT_FONT_SIZE_PT = 12;
export const MIN_FONT_SIZE_PT = 10;
export const MAX_FONT_SIZE_PT = 36;

export const EDITOR_FONT_SIZE_OPTIONS: readonly number[] = [
  10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36,
];

const FONT_FAMILY_MAP: Readonly<Record<EditorFontFamily, FontFamilyOption>> = {
  system: {
    id: 'system',
    label: 'Sistema (Padrão)',
    cssStack: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
    docxName: 'Calibri',
    pdfFamily: 'sans',
  },
  arial: {
    id: 'arial',
    label: 'Arial',
    cssStack: 'Arial, Helvetica, sans-serif',
    docxName: 'Arial',
    pdfFamily: 'sans',
  },
  calibri: {
    id: 'calibri',
    label: 'Calibri / Segoe UI',
    cssStack: "Calibri, 'Segoe UI', Arial, sans-serif",
    docxName: 'Calibri',
    pdfFamily: 'sans',
  },
  verdana: {
    id: 'verdana',
    label: 'Verdana',
    cssStack: 'Verdana, Geneva, sans-serif',
    docxName: 'Verdana',
    pdfFamily: 'sans',
  },
  georgia: {
    id: 'georgia',
    label: 'Georgia',
    cssStack: 'Georgia, serif',
    docxName: 'Georgia',
    pdfFamily: 'serif',
  },
  times: {
    id: 'times',
    label: 'Times New Roman',
    cssStack: "'Times New Roman', Times, serif",
    docxName: 'Times New Roman',
    pdfFamily: 'serif',
  },
  garamond: {
    id: 'garamond',
    label: 'Garamond',
    cssStack: 'Garamond, Georgia, serif',
    docxName: 'Garamond',
    pdfFamily: 'serif',
  },
  courier: {
    id: 'courier',
    label: 'Courier New',
    cssStack: "'Courier New', Courier, monospace",
    docxName: 'Courier New',
    pdfFamily: 'mono',
  },
  consolas: {
    id: 'consolas',
    label: 'Consolas',
    cssStack: "Consolas, 'Cascadia Code', 'Courier New', monospace",
    docxName: 'Consolas',
    pdfFamily: 'mono',
  },
};

export const EDITOR_FONT_FAMILY_OPTIONS: readonly FontFamilyOption[] = [
  FONT_FAMILY_MAP.system,
  FONT_FAMILY_MAP.arial,
  FONT_FAMILY_MAP.calibri,
  FONT_FAMILY_MAP.verdana,
  FONT_FAMILY_MAP.georgia,
  FONT_FAMILY_MAP.times,
  FONT_FAMILY_MAP.garamond,
  FONT_FAMILY_MAP.courier,
  FONT_FAMILY_MAP.consolas,
];

export function isEditorFontFamily(raw: unknown): raw is EditorFontFamily {
  return (
    raw === 'system' ||
    raw === 'arial' ||
    raw === 'calibri' ||
    raw === 'verdana' ||
    raw === 'georgia' ||
    raw === 'times' ||
    raw === 'garamond' ||
    raw === 'courier' ||
    raw === 'consolas'
  );
}

export function getFontFamilyOption(family: EditorFontFamily): FontFamilyOption {
  return FONT_FAMILY_MAP[family];
}

export function normalizeFontFamily(raw: unknown): EditorFontFamily {
  if (isEditorFontFamily(raw)) {
    return raw;
  }
  if (raw === 'serif') {
    return 'georgia';
  }
  if (raw === 'mono') {
    return 'consolas';
  }
  return DEFAULT_FONT_FAMILY;
}

export function normalizeFontSizePt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(MAX_FONT_SIZE_PT, Math.max(MIN_FONT_SIZE_PT, Math.round(raw)));
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed)) {
      return Math.min(MAX_FONT_SIZE_PT, Math.max(MIN_FONT_SIZE_PT, Math.round(parsed)));
    }
  }
  return DEFAULT_FONT_SIZE_PT;
}

export interface InlineRun {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly fontFamily?: EditorFontFamily;
  readonly fontSizePt?: number;
}

export interface DocumentBlock {
  readonly type: BlockType;
  readonly align: TextAlign;
  readonly runs: readonly InlineRun[];
}

export interface DocumentModel {
  readonly title: string;
  readonly fontFamily: EditorFontFamily;
  readonly fontSizePt: number;
  readonly blocks: readonly DocumentBlock[];
}

export interface DocumentStats {
  readonly words: number;
  readonly characters: number;
  readonly charactersNoSpaces: number;
  readonly paragraphs: number;
  readonly readingTimeMinutes: number;
}

export const DEFAULT_DOCUMENT_TITLE = 'Documento sem título';

const WORDS_PER_MINUTE = 200;
const MAX_DOCUMENT_TITLE_CHARS = 120;
const MAX_EXPORT_FILENAME_STEM_CHARS = 80;
const WORD_TOKEN_PATTERN = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;
const ILLEGAL_FILENAME_CHARS_PATTERN = /[<>:"/\\|?*]/g;

function isAllowedDocCharCode(code: number, preserveWhitespace: boolean): boolean {
  if (code >= 0x20 && code !== 0x7f) {
    return true;
  }
  return preserveWhitespace && (code === 0x09 || code === 0x0a || code === 0x0d);
}

export function stripControlChars(input: string, preserveWhitespace = false): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    if (isAllowedDocCharCode(input.charCodeAt(i), preserveWhitespace)) {
      out += input[i] ?? '';
    }
  }
  return out;
}

export function normalizeDocumentTitle(raw: string): string {
  const collapsed = stripControlChars(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DOCUMENT_TITLE_CHARS);
  return collapsed.length > 0 ? collapsed : DEFAULT_DOCUMENT_TITLE;
}

export function sanitizeExportFilename(title: string, format: ExportFormat): string {
  const normalized = normalizeDocumentTitle(title)
    .replace(ILLEGAL_FILENAME_CHARS_PATTERN, '')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_EXPORT_FILENAME_STEM_CHARS);

  const safeStem = normalized.length > 0 ? normalized : 'documento';
  return `${safeStem}.${format}`;
}

export function computeDocumentStats(text: string): DocumentStats {
  const normalized = text.replace(/\r\n?/g, '\n');
  const characters = normalized.length;
  const charactersNoSpaces = normalized.replace(/\s+/g, '').length;
  const wordMatches = normalized.match(WORD_TOKEN_PATTERN);
  const words = wordMatches ? wordMatches.length : 0;

  const trimmed = normalized.trim();
  const paragraphs =
    trimmed.length === 0
      ? 0
      : trimmed
          .split(/\n+/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0).length;

  const readingTimeMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));

  return {
    words,
    characters,
    charactersNoSpaces,
    paragraphs,
    readingTimeMinutes,
  };
}

export function joinBlockRunsText(block: DocumentBlock): string {
  return block.runs.map((run) => run.text).join('');
}

export function documentModelToPlainText(doc: DocumentModel): string {
  const lines: string[] = [];
  let orderedIndex = 0;

  for (const block of doc.blocks) {
    const content = joinBlockRunsText(block);
    if (block.type === 'ordered-item') {
      orderedIndex += 1;
      lines.push(`${String(orderedIndex)}. ${content}`);
      continue;
    }
    orderedIndex = 0;
    if (block.type === 'bullet-item') {
      lines.push(`• ${content}`);
    } else if (block.type === 'blockquote') {
      lines.push(`> ${content}`);
    } else {
      lines.push(content);
    }
  }

  return lines.join('\n');
}
