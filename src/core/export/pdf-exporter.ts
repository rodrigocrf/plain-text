import {
  getFontFamilyOption,
  normalizeDocumentTitle,
  type DocumentModel,
} from '@/core/editor/document-model';
import {
  encodeUtf16BeHex,
  encodeWinAnsiHex,
  layoutDocumentForPdf,
  PDF_FONT_SETS,
  PDF_MARGIN_X_PT,
  PDF_PAGE_HEIGHT_PT,
  PDF_PAGE_WIDTH_PT,
  type PdfLayoutLine,
  type PdfLineSegment,
  type PdfPageLayout,
} from '@/core/export/pdf-layout';

const textEncoder = new TextEncoder();

function fmt(num: number): string {
  return Number(num.toFixed(2)).toString();
}

function computeLineWidth(segments: readonly PdfLineSegment[]): number {
  let width = 0;
  for (const seg of segments) {
    width += seg.widthPt;
  }
  return width;
}

function countSpaceSegments(segments: readonly PdfLineSegment[]): number {
  let count = 0;
  for (const seg of segments) {
    if (seg.text.trim().length === 0) {
      count += 1;
    }
  }
  return count;
}

function resolveLineStartAndExtraSpace(line: PdfLayoutLine): {
  readonly startX: number;
  readonly extraPerSpace: number;
} {
  const totalWidth = computeLineWidth(line.segments);
  const freeWidth = Math.max(0, line.maxWidthPt - totalWidth);

  if (line.align === 'center') {
    return { startX: line.xPt + freeWidth / 2, extraPerSpace: 0 };
  }
  if (line.align === 'right') {
    return { startX: line.xPt + freeWidth, extraPerSpace: 0 };
  }
  if (line.align === 'justify' && !line.isLastLineInBlock && freeWidth > 0) {
    const spaces = countSpaceSegments(line.segments);
    if (spaces > 0) {
      return { startX: line.xPt, extraPerSpace: Math.min(freeWidth / spaces, 14) };
    }
  }
  return { startX: line.xPt, extraPerSpace: 0 };
}

function renderDecorationRule(x1: number, x2: number, y: number, thickness: number): string {
  return `q ${fmt(thickness)} w ${fmt(x1)} ${fmt(y)} m ${fmt(x2)} ${fmt(y)} l S Q`;
}

function renderSingleSegment(
  seg: PdfLineSegment,
  cursorX: number,
  line: PdfLayoutLine,
  extraPerSpace: number
): { readonly ops: string[]; readonly nextX: number } {
  const isSpace = seg.text.trim().length === 0;
  const advance = seg.widthPt + (isSpace ? extraPerSpace : 0);
  const ops: string[] = [];

  if (!isSpace) {
    ops.push(
      `BT /${seg.fontKey} ${fmt(seg.fontSizePt)} Tf 1 0 0 1 ${fmt(cursorX)} ${fmt(line.yPt)} Tm ${encodeWinAnsiHex(seg.text)} Tj ET`
    );
    const stroke = Math.max(0.6, seg.fontSizePt * 0.065);
    if (seg.underline) {
      ops.push(renderDecorationRule(cursorX, cursorX + seg.widthPt, line.yPt - 1.8, stroke));
    }
    if (seg.strikethrough) {
      const strikeY = line.yPt + seg.fontSizePt * 0.32;
      ops.push(renderDecorationRule(cursorX, cursorX + seg.widthPt, strikeY, stroke));
    }
  }

  return { ops, nextX: cursorX + advance };
}

function renderLayoutLineOps(line: PdfLayoutLine): string[] {
  const ops: string[] = [];

  if (line.isBlockquote) {
    const barX = PDF_MARGIN_X_PT + 4;
    const barBottom = line.yPt - 3;
    const barTop = line.yPt + line.fontSizePt * 1.15;
    ops.push(
      `q 0.06 0.46 0.43 RG 2.2 w ${fmt(barX)} ${fmt(barBottom)} m ${fmt(barX)} ${fmt(barTop)} l S Q`
    );
  }

  if (line.prefixText && line.prefixXPt !== undefined) {
    ops.push(
      `BT /F1 ${fmt(line.fontSizePt)} Tf 1 0 0 1 ${fmt(line.prefixXPt)} ${fmt(line.yPt)} Tm ${encodeWinAnsiHex(line.prefixText)} Tj ET`
    );
  }

  const textColor = line.isBlockquote ? '0.20 0.25 0.33 rg' : '0.06 0.09 0.16 rg';
  ops.push(textColor);

  const { startX, extraPerSpace } = resolveLineStartAndExtraSpace(line);
  let cursorX = startX;
  for (const seg of line.segments) {
    const rendered = renderSingleSegment(seg, cursorX, line, extraPerSpace);
    ops.push(...rendered.ops);
    cursorX = rendered.nextX;
  }

  return ops;
}

function buildPageStream(page: PdfPageLayout, pageIndex: number, totalPages: number): string {
  const ops: string[] = [];
  for (const line of page.lines) {
    ops.push(...renderLayoutLineOps(line));
  }

  const footerText = `Página ${String(pageIndex + 1)} de ${String(totalPages)}`;
  const footerX = PDF_PAGE_WIDTH_PT - PDF_MARGIN_X_PT - 64;
  ops.push(
    `0.42 0.47 0.55 rg BT /F1 9 Tf 1 0 0 1 ${fmt(footerX)} 28 Tm ${encodeWinAnsiHex(footerText)} Tj ET`
  );

  return `${ops.join('\n')}\n`;
}

function assemblePdfBinary(objects: readonly string[], infoObjId: number): Uint8Array {
  const parts: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let byteCursor = parts[0]?.length ?? 0;

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(byteCursor);
    const block = `${String(i + 1)} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
    parts.push(block);
    byteCursor += block.length;
  }

  const xrefStart = byteCursor;
  const xrefLines = [`xref\n0 ${String(objects.length + 1)}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`);
  }

  const trailer = [
    'trailer\n',
    `<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info ${String(infoObjId)} 0 R >>\n`,
    'startxref\n',
    `${String(xrefStart)}\n`,
    '%%EOF\n',
  ].join('');

  parts.push(...xrefLines, trailer);
  return textEncoder.encode(parts.join(''));
}

export function exportToPdf(doc: DocumentModel): Uint8Array {
  const pages = layoutDocumentForPdf(doc);
  const fonts = PDF_FONT_SETS[getFontFamilyOption(doc.fontFamily).pdfFamily];
  const fontBaseIds = { F1: 3, F2: 4, F3: 5, F4: 6 } as const;

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '', // placeholder para /Pages (obj 2)
    `<< /Type /Font /Subtype /Type1 /BaseFont /${fonts.regular} /Encoding /WinAnsiEncoding >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /${fonts.bold} /Encoding /WinAnsiEncoding >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /${fonts.italic} /Encoding /WinAnsiEncoding >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /${fonts.boldItalic} /Encoding /WinAnsiEncoding >>`,
  ];

  const pageObjIds: number[] = [];
  const fontDict = `/Font << /F1 ${String(fontBaseIds.F1)} 0 R /F2 ${String(fontBaseIds.F2)} 0 R /F3 ${String(fontBaseIds.F3)} 0 R /F4 ${String(fontBaseIds.F4)} 0 R >>`;

  for (let i = 0; i < pages.length; i += 1) {
    const pageLayout = pages[i];
    if (!pageLayout) {
      continue;
    }
    const stream = buildPageStream(pageLayout, i, pages.length);
    const contentObjId = objects.length + 1;
    objects.push(`<< /Length ${String(stream.length)} >>\nstream\n${stream}endstream`);

    const pageObjId = objects.length + 1;
    pageObjIds.push(pageObjId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(PDF_PAGE_WIDTH_PT)} ${fmt(PDF_PAGE_HEIGHT_PT)}] /Resources << ${fontDict} >> /Contents ${String(contentObjId)} 0 R >>`
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pageObjIds.length)} >>`;

  const infoObjId = objects.length + 1;
  const safeTitle = encodeUtf16BeHex(normalizeDocumentTitle(doc.title));
  const safeCreator = encodeUtf16BeHex('Plain Text — Revisor PT-BR');
  objects.push(`<< /Title ${safeTitle} /Creator ${safeCreator} >>`);

  return assemblePdfBinary(objects, infoObjId);
}
