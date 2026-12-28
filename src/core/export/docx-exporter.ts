import {
  getFontFamilyOption,
  normalizeDocumentTitle,
  normalizeFontSizePt,
  stripControlChars,
  type BlockType,
  type DocumentBlock,
  type DocumentModel,
  type InlineRun,
  type TextAlign,
} from '@/core/editor/document-model';
import { buildStoreZip } from '@/core/export/zip-writer';

const textEncoder = new TextEncoder();

const DOCX_HEADING_HALF_POINTS: Readonly<Record<'heading1' | 'heading2' | 'heading3', number>> = {
  heading1: 40,
  heading2: 32,
  heading3: 26,
};

function escapeXml(raw: string): string {
  return stripControlChars(raw, true)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function mapDocxAlignment(align: TextAlign): string {
  return align === 'justify' ? 'both' : align;
}

function isHeadingBlock(blockType: BlockType): blockType is 'heading1' | 'heading2' | 'heading3' {
  return blockType === 'heading1' || blockType === 'heading2' || blockType === 'heading3';
}

function resolveRunHalfPoints(
  run: InlineRun,
  blockType: BlockType,
  baseHalfPoints: number
): number {
  if (run.fontSizePt !== undefined) {
    return normalizeFontSizePt(run.fontSizePt) * 2;
  }
  return isHeadingBlock(blockType) ? DOCX_HEADING_HALF_POINTS[blockType] : baseHalfPoints;
}

function buildRunPropertiesXml(
  run: InlineRun,
  blockType: BlockType,
  defaultFontName: string,
  baseHalfPoints: number
): string {
  const heading = isHeadingBlock(blockType);
  const size = resolveRunHalfPoints(run, blockType, baseHalfPoints);
  const fontName = run.fontFamily ? getFontFamilyOption(run.fontFamily).docxName : defaultFontName;
  const parts: string[] = [
    `<w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:cs="${fontName}"/>`,
    `<w:sz w:val="${String(size)}"/>`,
    `<w:szCs w:val="${String(size)}"/>`,
  ];

  if (run.bold || heading) {
    parts.push('<w:b/>');
  }
  if (run.italic || blockType === 'blockquote') {
    parts.push('<w:i/>');
  }
  if (run.underline) {
    parts.push('<w:u w:val="single"/>');
  }
  if (run.strikethrough) {
    parts.push('<w:strike/>');
  }
  if (blockType === 'blockquote') {
    parts.push('<w:color w:val="334155"/>');
  }

  return `<w:rPr>${parts.join('')}</w:rPr>`;
}

function renderRunXml(
  run: InlineRun,
  blockType: BlockType,
  fontName: string,
  baseHalfPoints: number
): string {
  if (run.text.length === 0) {
    return '';
  }
  const rPr = buildRunPropertiesXml(run, blockType, fontName, baseHalfPoints);
  const lines = run.text.split('\n');
  const inner = lines
    .map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`)
    .join('<w:br/>');
  return `<w:r>${rPr}${inner}</w:r>`;
}

function buildParagraphPropertiesXml(block: DocumentBlock): string {
  const parts: string[] = [];
  if (block.align !== 'left') {
    parts.push(`<w:jc w:val="${mapDocxAlignment(block.align)}"/>`);
  }

  if (block.type === 'heading1') {
    parts.push('<w:spacing w:before="240" w:after="120"/>');
  } else if (block.type === 'heading2') {
    parts.push('<w:spacing w:before="200" w:after="100"/>');
  } else if (block.type === 'heading3') {
    parts.push('<w:spacing w:before="160" w:after="80"/>');
  } else if (block.type === 'blockquote') {
    parts.push(
      '<w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="0F766E"/></w:pBdr>',
      '<w:ind w:left="540"/>',
      '<w:spacing w:before="120" w:after="120"/>'
    );
  } else if (block.type === 'bullet-item' || block.type === 'ordered-item') {
    parts.push('<w:ind w:left="540" w:hanging="240"/>', '<w:spacing w:after="80"/>');
  } else {
    parts.push('<w:spacing w:after="140"/>');
  }

  return `<w:pPr>${parts.join('')}</w:pPr>`;
}

function buildListPrefixRun(
  blockType: BlockType,
  orderedIndex: number,
  fontName: string,
  baseHalfPoints: number
): string {
  if (blockType === 'bullet-item') {
    return renderRunXml({ text: '•\t' }, 'paragraph', fontName, baseHalfPoints);
  }
  if (blockType === 'ordered-item') {
    return renderRunXml(
      { text: `${String(orderedIndex)}.\t` },
      'paragraph',
      fontName,
      baseHalfPoints
    );
  }
  return '';
}

function renderDocumentBodyXml(doc: DocumentModel): string {
  const fontName = getFontFamilyOption(doc.fontFamily).docxName;
  const baseHalfPoints = normalizeFontSizePt(doc.fontSizePt) * 2;
  const paragraphs: string[] = [];
  let orderedIndex = 0;

  for (const block of doc.blocks) {
    orderedIndex = block.type === 'ordered-item' ? orderedIndex + 1 : 0;
    const pPr = buildParagraphPropertiesXml(block);
    const prefix = buildListPrefixRun(block.type, orderedIndex, fontName, baseHalfPoints);
    const runsXml = block.runs
      .map((run) => renderRunXml(run, block.type, fontName, baseHalfPoints))
      .join('');
    paragraphs.push(`<w:p>${pPr}${prefix}${runsXml}</w:p>`);
  }

  if (paragraphs.length === 0) {
    paragraphs.push('<w:p/>');
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    '  <w:body>',
    `    ${paragraphs.join('\n    ')}`,
    '    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>',
    '  </w:body>',
    '</w:document>',
  ].join('\n');
}

function buildContentTypesXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '</Types>',
  ].join('\n');
}

function buildRootRelsXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>',
    '</Relationships>',
  ].join('\n');
}

function buildDocumentRelsXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '</Relationships>',
  ].join('\n');
}

function buildStylesXml(fontName: string, baseHalfPoints: number): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    '  <w:docDefaults>',
    '    <w:rPrDefault><w:rPr>',
    `      <w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:cs="${fontName}"/>`,
    `      <w:sz w:val="${String(baseHalfPoints)}"/>`,
    `      <w:szCs w:val="${String(baseHalfPoints)}"/>`,
    '      <w:lang w:val="pt-BR"/>',
    '    </w:rPr></w:rPrDefault>',
    '    <w:pPrDefault><w:pPr><w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>',
    '  </w:docDefaults>',
    '</w:styles>',
  ].join('\n');
}

function buildCorePropsXml(title: string): string {
  const safeTitle = escapeXml(normalizeDocumentTitle(title));
  const nowIso = new Date().toISOString();
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    `  <dc:title>${safeTitle}</dc:title>`,
    '  <dc:creator>Plain Text — Revisor PT-BR</dc:creator>',
    `  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>`,
    `  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>`,
    '</cp:coreProperties>',
  ].join('\n');
}

export function exportToDocx(doc: DocumentModel): Uint8Array {
  const fontName = getFontFamilyOption(doc.fontFamily).docxName;
  const baseHalfPoints = normalizeFontSizePt(doc.fontSizePt) * 2;

  return buildStoreZip([
    { name: '[Content_Types].xml', data: textEncoder.encode(buildContentTypesXml()) },
    { name: '_rels/.rels', data: textEncoder.encode(buildRootRelsXml()) },
    { name: 'word/_rels/document.xml.rels', data: textEncoder.encode(buildDocumentRelsXml()) },
    { name: 'word/styles.xml', data: textEncoder.encode(buildStylesXml(fontName, baseHalfPoints)) },
    { name: 'word/document.xml', data: textEncoder.encode(renderDocumentBodyXml(doc)) },
    { name: 'docProps/core.xml', data: textEncoder.encode(buildCorePropsXml(doc.title)) },
  ]);
}
