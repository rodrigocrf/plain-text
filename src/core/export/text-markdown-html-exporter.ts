import {
  documentModelToPlainText,
  getFontFamilyOption,
  normalizeDocumentTitle,
  normalizeFontSizePt,
  type DocumentBlock,
  type DocumentModel,
  type InlineRun,
  type TextAlign,
} from '@/core/editor/document-model';

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function exportToPlainText(doc: DocumentModel): string {
  return documentModelToPlainText(doc);
}

function wrapMarkdownEmphasis(core: string, run: InlineRun): string {
  let formatted = core;
  if (run.bold && run.italic) {
    formatted = `***${formatted}***`;
  } else if (run.bold) {
    formatted = `**${formatted}**`;
  } else if (run.italic) {
    formatted = `*${formatted}*`;
  }
  if (run.strikethrough) {
    formatted = `~~${formatted}~~`;
  }
  if (run.underline) {
    formatted = `<u>${formatted}</u>`;
  }
  return formatted;
}

function formatMarkdownRun(run: InlineRun): string {
  if (run.text.length === 0) {
    return '';
  }
  const core = run.text.trim();
  if (core.length === 0) {
    return run.text;
  }
  const leadingSpaces = /^\s*/.exec(run.text)?.[0] ?? '';
  const trailingSpaces = /\s*$/.exec(run.text)?.[0] ?? '';
  return `${leadingSpaces}${wrapMarkdownEmphasis(core, run)}${trailingSpaces}`;
}

function formatMarkdownBlock(block: DocumentBlock, orderedIndex: number): string {
  const inline = block.runs.map(formatMarkdownRun).join('');
  if (block.type === 'heading1') {
    return `# ${inline}`;
  }
  if (block.type === 'heading2') {
    return `## ${inline}`;
  }
  if (block.type === 'heading3') {
    return `### ${inline}`;
  }
  if (block.type === 'blockquote') {
    return `> ${inline}`;
  }
  if (block.type === 'bullet-item') {
    return `- ${inline}`;
  }
  if (block.type === 'ordered-item') {
    return `${String(orderedIndex)}. ${inline}`;
  }
  return inline;
}

function isListBlock(block: DocumentBlock | undefined): boolean {
  return block?.type === 'bullet-item' || block?.type === 'ordered-item';
}

export function exportToMarkdown(doc: DocumentModel): string {
  const parts: string[] = [];
  let orderedIndex = 0;

  for (let i = 0; i < doc.blocks.length; i += 1) {
    const block = doc.blocks[i];
    if (!block) {
      continue;
    }
    orderedIndex = block.type === 'ordered-item' ? orderedIndex + 1 : 0;
    const rendered = formatMarkdownBlock(block, orderedIndex);
    const prev = doc.blocks[i - 1];
    if (i > 0) {
      const sameListRun = isListBlock(prev) && prev?.type === block.type;
      parts.push(sameListRun ? '\n' : '\n\n');
    }
    parts.push(rendered);
  }

  return parts.join('');
}

function buildInlineSpanStyle(run: InlineRun): string {
  const styles: string[] = [];
  if (run.fontFamily) {
    styles.push(`font-family:${getFontFamilyOption(run.fontFamily).cssStack}`);
  }
  if (run.fontSizePt !== undefined) {
    styles.push(`font-size:${String(normalizeFontSizePt(run.fontSizePt))}pt`);
  }
  return styles.join(';');
}

function renderHtmlRun(run: InlineRun): string {
  let content = escapeHtml(run.text).replace(/\n/g, '<br />');
  if (run.bold) {
    content = `<strong>${content}</strong>`;
  }
  if (run.italic) {
    content = `<em>${content}</em>`;
  }
  if (run.underline) {
    content = `<u>${content}</u>`;
  }
  if (run.strikethrough) {
    content = `<s>${content}</s>`;
  }
  const spanStyle = buildInlineSpanStyle(run);
  return spanStyle.length > 0 ? `<span style="${spanStyle}">${content}</span>` : content;
}

function renderHtmlRuns(runs: readonly InlineRun[]): string {
  const html = runs.map(renderHtmlRun).join('');
  return html.length > 0 ? html : '<br />';
}

function buildAlignAttr(align: TextAlign): string {
  return align === 'left' ? '' : ` style="text-align:${align};"`;
}

function renderSingleNonListHtmlBlock(block: DocumentBlock): string {
  const content = renderHtmlRuns(block.runs);
  const alignAttr = buildAlignAttr(block.align);
  if (block.type === 'heading1') {
    return `<h1${alignAttr}>${content}</h1>`;
  }
  if (block.type === 'heading2') {
    return `<h2${alignAttr}>${content}</h2>`;
  }
  if (block.type === 'heading3') {
    return `<h3${alignAttr}>${content}</h3>`;
  }
  if (block.type === 'blockquote') {
    return `<blockquote${alignAttr}>${content}</blockquote>`;
  }
  return `<p${alignAttr}>${content}</p>`;
}

function renderHtmlBodyBlocks(blocks: readonly DocumentBlock[]): string {
  const out: string[] = [];
  let activeList: 'ul' | 'ol' | null = null;

  const closeList = (): void => {
    if (activeList) {
      out.push(`</${activeList}>`);
      activeList = null;
    }
  };

  for (const block of blocks) {
    if (block.type === 'bullet-item' || block.type === 'ordered-item') {
      const listTag = block.type === 'bullet-item' ? 'ul' : 'ol';
      if (activeList !== listTag) {
        closeList();
        out.push(`<${listTag}>`);
        activeList = listTag;
      }
      out.push(`<li${buildAlignAttr(block.align)}>${renderHtmlRuns(block.runs)}</li>`);
      continue;
    }
    closeList();
    out.push(renderSingleNonListHtmlBlock(block));
  }

  closeList();
  return out.join('\n    ');
}

export function exportToHtml(doc: DocumentModel): string {
  const safeTitle = escapeHtml(normalizeDocumentTitle(doc.title));
  const fontFamily = getFontFamilyOption(doc.fontFamily).cssStack;
  const fontSize = `${String(normalizeFontSizePt(doc.fontSizePt))}pt`;
  const bodyContent = renderHtmlBodyBlocks(doc.blocks);

  return [
    '<!doctype html>',
    '<html lang="pt-BR">',
    '<head>',
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `  <title>${safeTitle}</title>`,
    '  <style>',
    `    body { max-width: 780px; margin: 40px auto; padding: 0 24px; color: #0f172a; background: #ffffff; font-family: ${fontFamily}; font-size: ${fontSize}; line-height: 1.65; }`,
    '    h1 { font-size: 1.85em; line-height: 1.25; margin: 0 0 0.6em; }',
    '    h2 { font-size: 1.45em; line-height: 1.3; margin: 1.2em 0 0.5em; }',
    '    h3 { font-size: 1.2em; line-height: 1.35; margin: 1.1em 0 0.4em; }',
    '    p { margin: 0 0 0.85em; }',
    '    blockquote { margin: 0.9em 0; padding: 0.4em 1em; border-left: 4px solid #0f766e; color: #334155; background: #f8fafc; }',
    '    ul, ol { margin: 0 0 0.9em; padding-left: 1.6em; }',
    '    li { margin: 0.25em 0; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <article>',
    `    ${bodyContent}`,
    '  </article>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
