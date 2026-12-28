import { describe, expect, it } from 'vitest';
import {
  computeDocumentStats,
  DEFAULT_DOCUMENT_TITLE,
  normalizeDocumentTitle,
  sanitizeExportFilename,
  type DocumentModel,
} from '@/core/editor/document-model';
import { exportDocument, EXPORT_FORMAT_OPTIONS } from '@/core/export/index';

const textDecoder = new TextDecoder('utf-8');

function buildRichSampleDoc(): DocumentModel {
  return {
    title: 'Relatório Técnico: Revisão PT-BR',
    fontFamily: 'arial',
    fontSizePt: 12,
    blocks: [
      { type: 'heading1', align: 'center', runs: [{ text: 'Relatório de Revisão' }] },
      {
        type: 'paragraph',
        align: 'justify',
        runs: [
          { text: 'Este texto contém ' },
          { text: 'acentuação', bold: true },
          { text: ', ' },
          { text: 'itálico', italic: true, fontFamily: 'georgia', fontSizePt: 16 },
          { text: ', ' },
          { text: 'sublinhado', underline: true },
          { text: ' e ' },
          { text: 'tachado', strikethrough: true, fontFamily: 'courier', fontSizePt: 14 },
          { text: ' — além de caracteres <script>alert(1)</script> & "aspas".' },
        ],
      },
      { type: 'heading2', align: 'left', runs: [{ text: 'Itens principais' }] },
      { type: 'bullet-item', align: 'left', runs: [{ text: 'Primeiro marcador com ç e ã' }] },
      { type: 'bullet-item', align: 'left', runs: [{ text: 'Segundo marcador' }] },
      { type: 'ordered-item', align: 'left', runs: [{ text: 'Passo um' }] },
      { type: 'ordered-item', align: 'left', runs: [{ text: 'Passo dois' }] },
      { type: 'blockquote', align: 'left', runs: [{ text: 'Uma citação importante.' }] },
    ],
  };
}

function parseZipEntryNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
  const count = view.getUint16(eocdOffset + 10, true);
  let cursor = view.getUint32(eocdOffset + 16, true);
  const names: string[] = [];

  for (let i = 0; i < count; i += 1) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    names.push(textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen)));
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

describe('document-model e exportadores (PDF, DOCX, TXT, MD, HTML)', () => {
  it('normaliza títulos, gera nomes seguros de arquivo e calcula estatísticas corretamente', () => {
    expect(normalizeDocumentTitle('   ')).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(sanitizeExportFilename('Relatório: Q1/2026 *final*?', 'pdf')).toBe(
      'Relatório-Q12026-final.pdf'
    );
    expect(sanitizeExportFilename('///...', 'docx')).toBe('documento.docx');

    expect(computeDocumentStats('')).toEqual({
      words: 0,
      characters: 0,
      charactersNoSpaces: 0,
      paragraphs: 0,
      readingTimeMinutes: 0,
    });

    const stats = computeDocumentStats('Olá mundo!\n\nSegunda linha com três palavras.');
    expect(stats.words).toBe(7);
    expect(stats.paragraphs).toBe(2);
    expect(stats.readingTimeMinutes).toBe(1);
  });

  it('exporta corretamente para TXT, Markdown e HTML escapando XSS', () => {
    const doc = buildRichSampleDoc();
    expect(EXPORT_FORMAT_OPTIONS.map((opt) => opt.format)).toEqual([
      'pdf',
      'docx',
      'txt',
      'md',
      'html',
    ]);

    const txt = exportDocument(doc, 'txt');
    const txtStr = textDecoder.decode(txt.bytes);
    expect(txt.filename).toBe('Relatório-Técnico-Revisão-PT-BR.txt');
    expect(txtStr).toContain('Relatório de Revisão');
    expect(txtStr).toContain('• Primeiro marcador com ç e ã');
    expect(txtStr).toContain('1. Passo um');
    expect(txtStr).toContain('> Uma citação importante.');

    const md = exportDocument(doc, 'md');
    const mdStr = textDecoder.decode(md.bytes);
    expect(mdStr).toContain('# Relatório de Revisão');
    expect(mdStr).toContain('**acentuação**');
    expect(mdStr).toContain('*itálico*');
    expect(mdStr).toContain('<u>sublinhado</u>');
    expect(mdStr).toContain('~~tachado~~');
    expect(mdStr).toContain('- Primeiro marcador com ç e ã');
    expect(mdStr).toContain('2. Passo dois');

    const html = exportDocument(doc, 'html');
    const htmlStr = textDecoder.decode(html.bytes);
    expect(htmlStr).toContain('<!doctype html>');
    expect(htmlStr).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlStr).not.toContain('<script>alert(1)</script>');
    expect(htmlStr).toContain('<strong>acentuação</strong>');
    expect(htmlStr).toContain('font-family: Arial');
    expect(htmlStr).toContain('font-size: 12pt');
    expect(htmlStr).toContain('Georgia');
    expect(htmlStr).toContain('font-size:16pt');
    expect(htmlStr).toContain('<ul>');
    expect(htmlStr).toContain('<ol>');
  });

  it('gera arquivo Word (.docx) OOXML válido com ZIP íntegro, acentuação PT-BR e escape XML', () => {
    const doc = buildRichSampleDoc();
    const docx = exportDocument(doc, 'docx');

    expect(docx.filename.endsWith('.docx')).toBe(true);
    expect(docx.bytes[0]).toBe(0x50); // 'P'
    expect(docx.bytes[1]).toBe(0x4b); // 'K'
    expect(docx.bytes[2]).toBe(0x03);
    expect(docx.bytes[3]).toBe(0x04);

    const entryNames = parseZipEntryNames(docx.bytes);
    expect(entryNames).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/styles.xml',
      'word/document.xml',
      'docProps/core.xml',
    ]);

    const rawDecoded = textDecoder.decode(docx.bytes);
    expect(rawDecoded).toContain('Relatório de Revisão');
    expect(rawDecoded).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;aspas&quot;');
    expect(rawDecoded).toContain('<w:b/>');
    expect(rawDecoded).toContain('<w:i/>');
    expect(rawDecoded).toContain('<w:u w:val="single"/>');
    expect(rawDecoded).toContain('<w:strike/>');
    expect(rawDecoded).toContain('w:ascii="Arial"');
    expect(rawDecoded).toContain('w:ascii="Georgia"');
    expect(rawDecoded).toContain('<w:sz w:val="32"/>');
    expect(rawDecoded).toContain('w:ascii="Courier New"');
  });

  it('gera arquivo PDF 1.4 válido com tabela xref íntegra, acentuação WinAnsi e múltiplas páginas para textos longos', () => {
    const longParagraph =
      'Parágrafo longo com acentuação brasileira: ação, coração, órgão, página, vírgula, café e revisão completa. '.repeat(
        12
      );
    const multiPageDoc: DocumentModel = {
      title: 'Documento Extenso PT-BR',
      fontFamily: 'times',
      fontSizePt: 14,
      blocks: [
        { type: 'heading1', align: 'center', runs: [{ text: 'Capítulo 1 — Introdução' }] },
        {
          type: 'paragraph',
          align: 'left',
          runs: [{ text: 'Trecho em destaque maior.', fontFamily: 'courier', fontSizePt: 18 }],
        },
        ...Array.from({ length: 18 }, () => ({
          type: 'paragraph' as const,
          align: 'justify' as const,
          runs: [{ text: longParagraph }],
        })),
      ],
    };

    const pdf = exportDocument(multiPageDoc, 'pdf');
    const ascii = textDecoder.decode(pdf.bytes);

    expect(pdf.filename).toBe('Documento-Extenso-PT-BR.pdf');
    expect(ascii.startsWith('%PDF-1.4\n')).toBe(true);
    expect(ascii.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(ascii).toContain('/Encoding /WinAnsiEncoding');
    expect(ascii).toContain('/BaseFont /Times-Roman');
    expect(ascii).toContain('xref\n');

    const countMatch = /\/Count (\d+)/.exec(ascii);
    expect(Number(countMatch?.[1] ?? '0')).toBeGreaterThanOrEqual(2);

    // Valida que todos os offsets na tabela xref apontam para o início exato de cada "N 0 obj"
    const xrefIdx = ascii.indexOf('xref\n');
    const startxrefMatch = /startxref\n(\d+)\n%%EOF/.exec(ascii);
    expect(Number(startxrefMatch?.[1])).toBe(xrefIdx);

    const objOffsetRegex = /^(\d{10}) 00000 n $/gm;
    let objNum = 1;
    let match = objOffsetRegex.exec(ascii);
    while (match !== null) {
      const offset = Number(match[1]);
      expect(ascii.startsWith(`${String(objNum)} 0 obj\n`, offset)).toBe(true);
      objNum += 1;
      match = objOffsetRegex.exec(ascii);
    }
    expect(objNum).toBeGreaterThan(6);
  });
});
