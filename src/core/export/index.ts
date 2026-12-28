import {
  sanitizeExportFilename,
  type DocumentModel,
  type ExportFormat,
} from '@/core/editor/document-model';
import { exportToDocx } from '@/core/export/docx-exporter';
import { exportToPdf } from '@/core/export/pdf-exporter';
import {
  exportToHtml,
  exportToMarkdown,
  exportToPlainText,
} from '@/core/export/text-markdown-html-exporter';

const textEncoder = new TextEncoder();

export interface ExportFormatOption {
  readonly format: ExportFormat;
  readonly label: string;
  readonly extension: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface ExportArtifact {
  readonly format: ExportFormat;
  readonly filename: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export const EXPORT_FORMAT_OPTIONS: readonly ExportFormatOption[] = [
  {
    format: 'pdf',
    label: 'PDF (.pdf)',
    extension: '.pdf',
    description: 'Documento pronto para envio e impressão',
    mimeType: 'application/pdf',
  },
  {
    format: 'docx',
    label: 'Word (.docx)',
    extension: '.docx',
    description: 'Compatível com Word, LibreOffice e Google Docs',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  {
    format: 'txt',
    label: 'Texto simples (.txt)',
    extension: '.txt',
    description: 'Compatibilidade universal sem formatação',
    mimeType: 'text/plain;charset=utf-8',
  },
  {
    format: 'md',
    label: 'Markdown (.md)',
    extension: '.md',
    description: 'Ideal para Notion, Obsidian e documentação',
    mimeType: 'text/markdown;charset=utf-8',
  },
  {
    format: 'html',
    label: 'Página Web (.html)',
    extension: '.html',
    description: 'Documento formatado autocontido para navegador',
    mimeType: 'text/html;charset=utf-8',
  },
];

const MIME_BY_FORMAT: Readonly<Record<ExportFormat, string>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
  html: 'text/html;charset=utf-8',
};

export function exportDocument(doc: DocumentModel, format: ExportFormat): ExportArtifact {
  const filename = sanitizeExportFilename(doc.title, format);
  const mimeType = MIME_BY_FORMAT[format];

  if (format === 'pdf') {
    return { format, filename, mimeType, bytes: exportToPdf(doc) };
  }
  if (format === 'docx') {
    return { format, filename, mimeType, bytes: exportToDocx(doc) };
  }
  if (format === 'txt') {
    return { format, filename, mimeType, bytes: textEncoder.encode(exportToPlainText(doc)) };
  }
  if (format === 'md') {
    return { format, filename, mimeType, bytes: textEncoder.encode(exportToMarkdown(doc)) };
  }
  return { format, filename, mimeType, bytes: textEncoder.encode(exportToHtml(doc)) };
}
