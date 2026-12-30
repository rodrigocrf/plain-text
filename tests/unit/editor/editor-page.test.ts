// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRevisionError, err, ok } from '@/core/errors/app-error';
import type { ExportArtifact } from '@/core/export/index';
import { createInMemoryDocumentRepository } from '@/editor/document-storage';
import type { EditorClient } from '@/editor/editor-client';
import { EditorVisualOverlay } from '@/editor/editor-overlay';
import type { FileExportAdapter } from '@/editor/file-downloader';
import { initializeEditorPage } from '@/editor/index';
import { extractDocumentModel, sanitizeHtmlToFragment } from '@/editor/dom-serializer';
import { applyTextDiffToEditorCanvas, readEditorPlainText } from '@/editor/rich-text-applier';
import type { PublicConfig } from '@/shared/storage-schema';

function mountEditorHtml(): void {
  const htmlPath = path.resolve(import.meta.dirname, '../../../src/entrypoints/editor/index.html');
  const rawHtml = fs
    .readFileSync(htmlPath, 'utf8')
    .replace(/<link[^>]*>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');
  const parsed = new DOMParser().parseFromString(rawHtml, 'text/html');
  document.body.replaceChildren(...Array.from(parsed.body.childNodes));
}

function createPublicConfig(overrides: Partial<PublicConfig> = {}): PublicConfig {
  return {
    activeProvider: 'gemini',
    hasConsentForActiveProvider: true,
    isDomainDisabled: false,
    hasSeenOnboardingTooltip: true,
    realtimeSpellcheckEnabled: true,
    realtimeAiPreviewEnabled: true,
    colorVisionProfile: 'default',
    correctionShortcut: 'Tab',
    customCorrectionShortcut: null,
    themeMode: 'system',
    ...overrides,
  };
}

function createMockClient(overrides: Partial<EditorClient> = {}): EditorClient {
  return {
    getPublicConfig: () => Promise.resolve(createPublicConfig()),
    spellcheck: () => Promise.resolve([]),
    previewRevision: () => Promise.resolve({ source: 'skipped', issues: [] }),
    reviseText: (text) =>
      Promise.resolve(
        ok({
          correctedText: text.replace(/nos vai/gi, 'nós vamos').replace(/amanha/gi, 'amanhã'),
          correctionCount: 2,
          providerId: 'gemini',
        })
      ),
    warmup: () => Promise.resolve(true),
    openOptions: () => Promise.resolve(true),
    consumeDraft: () => Promise.resolve(null),
    ...overrides,
  };
}

function createMockFileAdapter(): {
  readonly adapter: FileExportAdapter;
  readonly downloads: ExportArtifact[];
  readonly copySpy: ReturnType<typeof vi.fn>;
  readonly printSpy: ReturnType<typeof vi.fn>;
} {
  const downloads: ExportArtifact[] = [];
  const copySpy = vi.fn(() => Promise.resolve(true));
  const printSpy = vi.fn();
  return {
    adapter: {
      download: (artifact) => {
        downloads.push(artifact);
      },
      copyText: copySpy,
      print: printSpy,
    },
    downloads,
    copySpy,
    printSpy,
  };
}

function selectNodeRange(node: Node, start: number, end: number): void {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

describe('editor de texto autônomo', () => {
  beforeEach(() => {
    mountEditorHtml();
    window.history.replaceState(null, '', '/editor.html');
  });

  it('preserva nós inline <strong> em fronteiras exatas de texto ao aplicar diff em múltiplos parágrafos', () => {
    const canvas = document.createElement('div');
    for (let i = 1; i <= 40; i += 1) {
      const p = document.createElement('p');
      p.appendChild(document.createTextNode(`Parágrafo ${String(i)}: Nos vai revisar `));
      const strong = document.createElement('strong');
      strong.textContent = 'amanha';
      p.appendChild(strong);
      p.appendChild(document.createTextNode(' cedo.'));
      canvas.appendChild(p);
    }

    const original = readEditorPlainText(canvas);
    const corrected = original.replace(/Nos vai/g, 'Nós vamos').replace(/amanha/g, 'amanhã');
    applyTextDiffToEditorCanvas(canvas, original, corrected);

    const strongNodes = Array.from(canvas.querySelectorAll('strong'));
    expect(strongNodes).toHaveLength(40);
    for (const node of strongNodes) {
      expect(node.textContent).toBe('amanhã');
    }
    expect(readEditorPlainText(canvas)).toBe(corrected);
  });

  it('sanitiza HTML colado removendo scripts, atributos perigosos e imagens externas preservando formatação segura', () => {
    const dirty =
      '<h1>Título</h1><p onclick="alert(1)">Texto <strong onmouseover="x()">forte</strong> e <em>itálico</em><script>alert(2)</script><img src="https://evil.test/x.png" onerror="alert(3)"></p>';
    const frag = sanitizeHtmlToFragment(dirty, document);
    const holder = document.createElement('div');
    holder.appendChild(frag);

    expect(holder.querySelector('script')).toBeNull();
    expect(holder.querySelector('img')).toBeNull();
    expect(holder.querySelector('h1')?.textContent).toBe('Título');
    expect(holder.querySelector('strong')?.textContent).toBe('forte');
    expect(holder.querySelector('strong')?.attributes.length).toBe(0);
    expect(holder.querySelector('p')?.attributes.length).toBe(0);
  });

  it('revisa textos de qualquer tamanho em múltiplos lotes, preserva formatação inline, oferece Desfazer e exporta nos 5 formatos', async () => {
    const reviseCalls: string[] = [];
    const client = createMockClient({
      reviseText: (chunkText) => {
        reviseCalls.push(chunkText);
        return Promise.resolve(
          ok({
            correctedText: chunkText
              .replace(/nos vai/gi, 'Nós vamos')
              .replace(/amanha/gi, 'amanhã'),
            correctionCount: 2,
            providerId: 'gemini',
          })
        );
      },
    });
    const { adapter, downloads, copySpy, printSpy } = createMockFileAdapter();

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      fileAdapter: adapter,
      spellcheckDebounceMs: 10,
      aiPreviewDebounceMs: 20,
      batchMaxChars: 120,
    });

    try {
      const canvas = document.getElementById('editor-canvas');
      const titleInput = document.getElementById('document-title-input') as HTMLInputElement;
      const reviseBtn = document.getElementById('revise-btn') as HTMLButtonElement;
      const undoBtn = document.getElementById('undo-revision-btn') as HTMLButtonElement;
      const statsEl = document.getElementById('document-stats');

      expect(canvas).not.toBeNull();
      titleInput.value = 'Meu Texto Longo';

      // Cria 3 parágrafos com formatação <strong> excedendo batchMaxChars (120) -> múltiplos lotes
      const p1 = document.createElement('p');
      p1.appendChild(document.createTextNode('Primeiro bloco: nos vai revisar '));
      const strong = document.createElement('strong');
      strong.textContent = 'amanha';
      p1.appendChild(strong);
      p1.appendChild(document.createTextNode(' com muito cuidado e atenção total ao texto.'));

      const p2 = document.createElement('p');
      p2.textContent =
        'Segundo bloco: nos vai concluir tudo amanha de manhã sem deixar nenhum erro para trás.';

      const p3 = document.createElement('p');
      p3.textContent =
        'Terceiro bloco: nos vai salvar o resultado amanha em PDF, DOCX, TXT, Markdown e HTML.';

      canvas?.replaceChildren(p1, p2, p3);
      canvas?.dispatchEvent(new Event('input', { bubbles: true }));

      expect(statsEl?.textContent).toContain('palavras');
      expect(statsEl?.textContent).toContain('3 parágrafos');

      reviseBtn.click();
      await vi.waitFor(() => {
        expect(undoBtn.hidden).toBe(false);
      });

      expect(reviseCalls.length).toBeGreaterThanOrEqual(2);
      const updated = readEditorPlainText(canvas as HTMLElement);
      expect(updated).toContain('Nós vamos revisar amanhã');
      expect(updated).toContain('Nós vamos salvar o resultado amanhã');
      // Formatação <strong> preservada na palavra corrigida
      expect(canvas?.querySelector('strong')?.textContent).toBe('amanhã');

      // Desfazer restaura exatamente o texto pré-revisão
      undoBtn.click();
      expect(readEditorPlainText(canvas as HTMLElement)).toContain('nos vai revisar amanha');

      // Refazer reaplica a revisão
      (document.getElementById('cmd-redo') as HTMLButtonElement).click();
      expect(readEditorPlainText(canvas as HTMLElement)).toContain('Nós vamos revisar amanhã');

      // Exporta nos 5 formatos populares
      for (const fmt of ['pdf', 'docx', 'txt', 'md', 'html']) {
        const btn = document.querySelector<HTMLButtonElement>(`[data-export-format="${fmt}"]`);
        expect(btn).not.toBeNull();
        btn?.click();
      }
      expect(downloads.map((d) => d.filename)).toEqual([
        'Meu-Texto-Longo.pdf',
        'Meu-Texto-Longo.docx',
        'Meu-Texto-Longo.txt',
        'Meu-Texto-Longo.md',
        'Meu-Texto-Longo.html',
      ]);

      (document.getElementById('copy-plain-btn') as HTMLButtonElement).click();
      await vi.waitFor(() => {
        expect(copySpy).toHaveBeenCalledTimes(1);
      });

      (document.getElementById('print-doc-btn') as HTMLButtonElement).click();
      expect(printSpy).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it('importa rascunho via handoff em RAM, remove token da URL e aplica sugestão individual do painel', async () => {
    window.history.replaceState(null, '', '/editor.html?handoff=token-handoff-12345');
    const consumeSpy = vi.fn(() => Promise.resolve('Nos vai amanha.'));
    const client = createMockClient({
      consumeDraft: consumeSpy,
      spellcheck: () =>
        Promise.resolve([
          {
            start: 8,
            end: 14,
            description: 'Faltou acento til em "amanhã".',
            suggestion: 'amanhã',
          },
        ]),
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      spellcheckDebounceMs: 5,
      aiPreviewDebounceMs: 5_000,
    });

    try {
      expect(consumeSpy).toHaveBeenCalledWith('token-handoff-12345');
      expect(window.location.search).toBe('');

      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      expect(readEditorPlainText(canvas)).toBe('Nos vai amanha.');

      await vi.waitFor(() => {
        expect(document.getElementById('review-panel')?.getAttribute('data-issue-count')).toBe('1');
      });

      const applyBtn = document.querySelector<HTMLButtonElement>(
        '[data-action="apply-single-issue"]'
      );
      expect(applyBtn).not.toBeNull();
      applyBtn?.click();
      expect(readEditorPlainText(canvas)).toBe('Nos vai amanhã.');
    } finally {
      cleanup();
    }
  });

  it('exibe erro acionável com botão de Configurações quando falta consentimento LGPD', async () => {
    const openOptionsSpy = vi.fn(() => Promise.resolve(true));
    const client = createMockClient({
      getPublicConfig: () =>
        Promise.resolve(createPublicConfig({ hasConsentForActiveProvider: false })),
      reviseText: () => Promise.resolve(err(createRevisionError('CONSENT_REQUIRED', false))),
      openOptions: openOptionsSpy,
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      spellcheckDebounceMs: 5_000,
    });

    try {
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const p = document.createElement('p');
      p.textContent = 'Texto de teste.';
      canvas.replaceChildren(p);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      (document.getElementById('revise-btn') as HTMLButtonElement).click();

      const banner = document.getElementById('editor-banner');
      const bannerOptionsBtn = document.getElementById('banner-options-btn') as HTMLButtonElement;
      await vi.waitFor(() => {
        expect(banner?.getAttribute('data-variant')).toBe('error');
      });
      expect(bannerOptionsBtn.hidden).toBe(false);
      bannerOptionsBtn.click();
      expect(openOptionsSpy).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it('corrige todos os parágrafos mesmo com linhas em branco <p><br></p> e quando a IA normaliza quebras de linha', () => {
    const canvas = document.createElement('div');
    const h2 = document.createElement('h2');
    h2.textContent = 'Esse é um teste!';
    const spacer1 = document.createElement('p');
    spacer1.appendChild(document.createElement('br'));
    const p2 = document.createElement('p');
    p2.textContent = 'Testando para ver se esta tudo certo.';
    const spacer2 = document.createElement('p');
    spacer2.appendChild(document.createElement('br'));
    const p3 = document.createElement('p');
    p3.appendChild(document.createTextNode('Como ganha mais '));
    const strong = document.createElement('strong');
    strong.textContent = 'dinheru';
    p3.appendChild(strong);
    p3.appendChild(document.createTextNode(' nesse pais governado por lule?'));
    const spacer3 = document.createElement('p');
    spacer3.appendChild(document.createElement('br'));
    const p4 = document.createElement('p');
    p4.textContent = 'Por que o povo nao se revolta?';
    canvas.replaceChildren(h2, spacer1, p2, spacer2, p3, spacer3, p4);

    const original = readEditorPlainText(canvas);
    // Simula IA devolvendo quebras simples (\n) em vez de \n\n entre os blocos
    const correctedCollapsedNewlines = [
      'Esse é um teste!',
      'Testando para ver se está tudo certo.',
      'Como ganhar mais dinheiro nesse país governado por Lula?',
      'Por que o povo não se revolta?',
    ].join('\n');

    applyTextDiffToEditorCanvas(canvas, original, correctedCollapsedNewlines);

    expect(p2.textContent).toBe('Testando para ver se está tudo certo.');
    expect(p3.textContent).toBe('Como ganhar mais dinheiro nesse país governado por Lula?');
    expect(p3.querySelector('strong')?.textContent).toBe('dinheiro');
    expect(p4.textContent).toBe('Por que o povo não se revolta?');
    // Linhas em branco <p><br></p> preservadas visualmente no DOM
    expect(canvas.querySelectorAll('br')).toHaveLength(3);
  });

  it('verifica ortografia offline após revisão e nunca exibe "Sem erros" se restarem palavras incorretas', async () => {
    const client = createMockClient({
      reviseText: () =>
        Promise.resolve(
          ok({
            // IA corrigiu "pais" mas deixou "dinheru" e "lule" sem alteração
            correctedText: 'Como ganhar mais dinheru nesse país governado por lule?',
            correctionCount: 2,
            providerId: 'gemini',
          })
        ),
      spellcheck: (text) => {
        const spans = [];
        const dinheruIdx = text.indexOf('dinheru');
        if (dinheruIdx >= 0) {
          spans.push({
            start: dinheruIdx,
            end: dinheruIdx + 'dinheru'.length,
            description: 'Ortografia: provável grafia incorreta.',
            suggestion: 'dinheiro',
          });
        }
        const luleIdx = text.indexOf('lule');
        if (luleIdx >= 0) {
          spans.push({
            start: luleIdx,
            end: luleIdx + 'lule'.length,
            description: 'Palavra não encontrada no dicionário PT-BR.',
            suggestion: 'Lula',
          });
        }
        return Promise.resolve(spans);
      },
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      initialAutoSaveEnabled: false,
      spellcheckDebounceMs: 5_000,
      aiPreviewDebounceMs: 5_000,
    });

    try {
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const p = document.createElement('p');
      p.textContent = 'Como ganha mais dinheru nesse pais governado por lule?';
      canvas.replaceChildren(p);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      (document.getElementById('revise-btn') as HTMLButtonElement).click();

      const pill = document.getElementById('review-count-pill');
      await vi.waitFor(() => {
        expect(document.getElementById('review-panel')?.getAttribute('data-issue-count')).toBe('2');
      });
      expect(pill?.textContent).not.toBe('Sem erros');
      expect(pill?.getAttribute('data-state')).toBe('issues');
    } finally {
      cleanup();
    }
  });

  it('reaproveita pré-análise por IA em cache ao pressionar atalho Tab sem nova chamada de rede', async () => {
    const reviseSpy = vi.fn(() =>
      Promise.resolve(
        ok({
          correctedText: 'Nós vamos amanhã.',
          correctionCount: 2,
          providerId: 'gemini' as const,
        })
      )
    );
    const client = createMockClient({
      previewRevision: () =>
        Promise.resolve({
          source: 'ai',
          correctedText: 'Nós vamos amanhã.',
          issues: [
            {
              start: 0,
              end: 7,
              description: 'Concordância verbal.',
              suggestion: 'Nós vamos',
            },
          ],
        }),
      reviseText: reviseSpy,
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      initialAutoSaveEnabled: false,
      spellcheckDebounceMs: 5,
      aiPreviewDebounceMs: 10,
    });

    try {
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const p = document.createElement('p');
      p.textContent = 'Nos vai amanha.';
      canvas.replaceChildren(p);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      await vi.waitFor(() => {
        expect(document.getElementById('review-panel')?.getAttribute('data-issue-count')).toBe('1');
      });

      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      p.dispatchEvent(tabEvent);
      expect(tabEvent.defaultPrevented).toBe(true);

      await vi.waitFor(() => {
        expect(readEditorPlainText(canvas)).toBe('Nós vamos amanhã.');
        expect(document.getElementById('review-count-pill')?.getAttribute('data-state')).toBe(
          'clean'
        );
      });
      expect(reviseSpy).toHaveBeenCalledTimes(0);

      // Após limpo, Tab não é mais interceptado (mesmo comportamento das caixas web)
      const secondTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      p.dispatchEvent(secondTab);
      expect(secondTab.defaultPrevented).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('aplica tipo de fonte e tamanho de fonte ao documento inteiro e à seleção e exporta fielmente', async () => {
    const { adapter, downloads } = createMockFileAdapter();
    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client: createMockClient(),
      fileAdapter: adapter,
      initialAutoSaveEnabled: false,
      spellcheckDebounceMs: 5_000,
    });

    try {
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const paper = document.getElementById('paper-sheet') as HTMLElement;
      const fontSelect = document.getElementById('font-family-select') as HTMLSelectElement;
      const sizeSelect = document.getElementById('font-size-select') as HTMLSelectElement;
      const incBtn = document.getElementById('font-size-inc-btn') as HTMLButtonElement;
      const decBtn = document.getElementById('font-size-dec-btn') as HTMLButtonElement;

      const p = document.createElement('p');
      p.textContent = 'Texto normal e destaque aqui.';
      canvas.replaceChildren(p);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      // Sem seleção: altera fonte e tamanho padrão do documento
      fontSelect.value = 'georgia';
      fontSelect.dispatchEvent(new Event('change'));
      incBtn.click(); // 12 -> 14
      expect(paper.getAttribute('data-font')).toBe('georgia');
      expect(paper.getAttribute('data-size-pt')).toBe('14');
      expect(sizeSelect.value).toBe('14');

      decBtn.click(); // 14 -> 12
      expect(paper.getAttribute('data-size-pt')).toBe('12');

      // Com seleção: aplica fonte Courier New + 20 pt apenas na palavra "destaque"
      const textNode = p.firstChild as Text;
      const startOffset = textNode.data.indexOf('destaque');
      selectNodeRange(textNode, startOffset, startOffset + 'destaque'.length);

      fontSelect.value = 'courier';
      fontSelect.dispatchEvent(new Event('change'));

      const styledSpan = canvas.querySelector<HTMLElement>('[data-font-family="courier"]');
      if (!styledSpan || !styledSpan.firstChild) {
        throw new Error('Span com fonte Courier New não foi aplicado à seleção.');
      }
      expect(styledSpan.textContent).toBe('destaque');
      selectNodeRange(styledSpan.firstChild, 0, 'destaque'.length);
      sizeSelect.value = '20';
      sizeSelect.dispatchEvent(new Event('change'));

      const model = extractDocumentModel(canvas, {
        title: 'Teste Fontes',
        fontFamily: 'georgia',
        fontSizePt: 12,
      });
      const firstBlock = model.blocks[0];
      const styledRun = firstBlock?.runs.find((r) => r.text === 'destaque');
      expect(styledRun).toMatchObject({ fontFamily: 'courier', fontSizePt: 20 });

      (document.querySelector('[data-export-format="html"]') as HTMLButtonElement).click();
      const firstDownload = downloads[0];
      if (!firstDownload) {
        throw new Error('Exportação HTML não gerou arquivo.');
      }
      const htmlContent = new TextDecoder().decode(firstDownload.bytes);
      expect(htmlContent).toContain('Georgia');
      expect(htmlContent).toContain('Courier New');
      expect(htmlContent).toContain('font-size:20pt');
    } finally {
      cleanup();
    }
  });

  it('salva documentos localmente, restaura ao reabrir, alterna entre textos salvos e respeita toggle de auto-save', async () => {
    const sharedRepo = createInMemoryDocumentRepository();
    const cleanup1 = await initializeEditorPage({
      doc: document,
      win: window,
      client: createMockClient(),
      documentRepository: sharedRepo,
      initialAutoSaveEnabled: true,
      autoSaveDebounceMs: 10,
      spellcheckDebounceMs: 5_000,
    });

    try {
      const titleInput = document.getElementById('document-title-input') as HTMLInputElement;
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const fontSelect = document.getElementById('font-family-select') as HTMLSelectElement;
      const sizeSelect = document.getElementById('font-size-select') as HTMLSelectElement;

      titleInput.value = 'Rascunho Um';
      titleInput.dispatchEvent(new Event('input'));
      fontSelect.value = 'times';
      fontSelect.dispatchEvent(new Event('change'));
      sizeSelect.value = '16';
      sizeSelect.dispatchEvent(new Event('change'));

      const p1 = document.createElement('p');
      p1.textContent = 'Conteúdo persistido do primeiro documento.';
      canvas.replaceChildren(p1);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      await vi.waitFor(() => {
        expect(document.getElementById('saved-docs-count')?.textContent).toBe('1');
      });

      // Inicia segundo documento e salva
      (document.getElementById('new-doc-btn') as HTMLButtonElement).click();
      await vi.waitFor(() => {
        expect(titleInput.value).toBe('Documento sem título');
      });
      titleInput.value = 'Rascunho Dois';
      titleInput.dispatchEvent(new Event('input'));
      const p2 = document.createElement('p');
      p2.textContent = 'Texto do segundo rascunho.';
      canvas.replaceChildren(p2);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      await vi.waitFor(() => {
        expect(document.getElementById('saved-docs-count')?.textContent).toBe('2');
      });

      // Abre painel "Meus textos" e alterna para o primeiro documento
      (document.getElementById('toggle-docs-panel-btn') as HTMLButtonElement).click();
      expect((document.getElementById('documents-panel') as HTMLElement).hidden).toBe(false);

      const items = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-action="open-saved-doc"]')
      );
      const firstDocBtn = items.find((btn) => btn.textContent.includes('Rascunho Um'));
      expect(firstDocBtn).toBeDefined();
      firstDocBtn?.click();

      await vi.waitFor(() => {
        expect(titleInput.value).toBe('Rascunho Um');
        expect(readEditorPlainText(canvas)).toBe('Conteúdo persistido do primeiro documento.');
        expect(document.getElementById('paper-sheet')?.getAttribute('data-font')).toBe('times');
        expect(document.getElementById('paper-sheet')?.getAttribute('data-size-pt')).toBe('16');
      });
    } finally {
      cleanup1();
    }

    // Reabre a guia do Editor (nova sessão com mesmo repositório) -> restaura automaticamente
    mountEditorHtml();
    const cleanup2 = await initializeEditorPage({
      doc: document,
      win: window,
      client: createMockClient(),
      documentRepository: sharedRepo,
      initialAutoSaveEnabled: true,
      autoSaveDebounceMs: 10,
      spellcheckDebounceMs: 5_000,
    });

    try {
      expect(document.getElementById('saved-docs-count')?.textContent).toBe('2');
      expect(
        readEditorPlainText(document.getElementById('editor-canvas') as HTMLElement)
      ).toContain('Texto do segundo rascunho.');

      // Desativa auto-save -> status indica memória apenas
      const autoSaveToggle = document.getElementById('autosave-toggle') as HTMLInputElement;
      autoSaveToggle.checked = false;
      autoSaveToggle.dispatchEvent(new Event('change'));
      await vi.waitFor(() => {
        expect(document.getElementById('save-status-label')?.textContent).toBe('Apenas em memória');
      });

      // Exclui um documento e depois limpa tudo
      document.querySelector<HTMLButtonElement>('[data-action="delete-saved-doc"]')?.click();
      await vi.waitFor(() => {
        expect(document.getElementById('saved-docs-count')?.textContent).toBe('1');
      });
      (document.getElementById('clear-saved-docs-btn') as HTMLButtonElement).click();
      await vi.waitFor(() => {
        expect(document.getElementById('saved-docs-count')?.textContent).toBe('0');
      });
    } finally {
      cleanup2();
    }
  });

  it('renderiza sublinhados SVG, adapta para acromatopsia e exibe card no hover com botão Aplicar', () => {
    const shell = document.getElementById('editor-app-shell') as HTMLElement;
    const viewport = document.getElementById('canvas-viewport') as HTMLElement;
    const canvas = document.getElementById('editor-canvas') as HTMLElement;
    const p = document.createElement('p');
    p.textContent = 'Tenho dinheru aqui.';
    canvas.replaceChildren(p);

    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 900, 600));
    const rectSpy = vi
      .spyOn(Range.prototype, 'getClientRects')
      .mockReturnValue([new DOMRect(120, 140, 64, 20)] as unknown as DOMRectList);

    const applied: string[] = [];
    const overlay = new EditorVisualOverlay(
      shell,
      viewport,
      canvas,
      {
        onApplyIssue: (span) => {
          applied.push(span.suggestion ?? '');
        },
      },
      document,
      window
    );

    try {
      overlay.renderIssues('Tenho dinheru aqui.', [
        {
          start: 6,
          end: 13,
          description: 'Grafia recomendada: dinheiro.',
          suggestion: 'dinheiro',
        },
      ]);

      const underlineLayer = shell.querySelector('[data-editor-underlines="true"]');
      const svg = underlineLayer?.querySelector('svg.ed-underline-svg');
      expect(svg).not.toBeNull();
      expect(svg?.querySelector('rect')).not.toBeNull();

      // Acromatopsia troca <rect> sólido por <line stroke-dasharray="6 3">
      overlay.setColorVisionProfile('achromatopsia');
      const dashedLine = underlineLayer?.querySelector('svg.ed-underline-svg line');
      expect(dashedLine?.getAttribute('stroke-dasharray')).toBe('6 3');

      // Hover sobre a palavra sublinhada exibe o card flutuante com Aplicar
      overlay.handlePointerMove(140, 150);
      const hoverCard = shell.querySelector<HTMLElement>('[data-editor-hover-card="true"]');
      expect(hoverCard?.hidden).toBe(false);
      expect(hoverCard?.textContent).toContain('dinheru');
      expect(hoverCard?.textContent).toContain('dinheiro');

      const applyBtn = hoverCard?.querySelector<HTMLButtonElement>(
        '[data-action="hover-apply-issue"]'
      );
      applyBtn?.click();
      expect(applied).toEqual(['dinheiro']);
    } finally {
      overlay.destroy();
      rectSpy.mockRestore();
    }
  });

  it('mostra a palavra anterior junto a espaços desnecessários na barra lateral e aplica a correção sem perder a palavra', async () => {
    const client = createMockClient({
      spellcheck: (text) => {
        const idx = text.indexOf('  ');
        if (idx < 0) {
          return Promise.resolve([]);
        }
        return Promise.resolve([
          {
            start: idx,
            end: idx + 2,
            description: 'Entre palavras deve haver apenas um espaço simples.',
            suggestion: ' ',
          },
        ]);
      },
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      initialAutoSaveEnabled: false,
      spellcheckDebounceMs: 5,
      aiPreviewDebounceMs: 5_000,
    });

    try {
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const p = document.createElement('p');
      // Simula NBSP inserido pelo contenteditable ao digitar dois espaços
      p.textContent = 'Como ganhar \u00A0mais aqui.';
      canvas.replaceChildren(p);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      await vi.waitFor(() => {
        expect(document.getElementById('review-panel')?.getAttribute('data-issue-count')).toBe('1');
      });

      const origChip = document.querySelector<HTMLElement>('.review-issue-original');
      const suggChip = document.querySelector<HTMLElement>('.review-issue-suggestion');
      expect(origChip?.textContent).toBe('ganhar␣␣');
      expect(origChip?.querySelectorAll('.review-issue-ws')).toHaveLength(2);
      expect(suggChip?.textContent).toBe('ganhar␣');
      expect(suggChip?.querySelectorAll('.review-issue-ws')).toHaveLength(1);

      document.querySelector<HTMLButtonElement>('[data-action="apply-single-issue"]')?.click();
      expect(readEditorPlainText(canvas)).toBe('Como ganhar mais aqui.');
    } finally {
      cleanup();
    }
  });

  it('oculta automaticamente a notificação de sucesso após o tempo configurado, pausa no hover e mantém erros fixos', async () => {
    let shouldFail = false;
    const client = createMockClient({
      reviseText: (text) =>
        shouldFail
          ? Promise.resolve(err(createRevisionError('CONSENT_REQUIRED', false)))
          : Promise.resolve(
              ok({
                correctedText: text.replace(/amanha/gi, 'amanhã'),
                correctionCount: 1,
                providerId: 'gemini',
              })
            ),
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      initialAutoSaveEnabled: false,
      spellcheckDebounceMs: 5_000,
      aiPreviewDebounceMs: 5_000,
      bannerAutoDismissMs: 80,
    });

    try {
      const canvas = document.getElementById('editor-canvas') as HTMLElement;
      const banner = document.getElementById('editor-banner') as HTMLElement;
      const p = document.createElement('p');
      p.textContent = 'Revisar amanha.';
      canvas.replaceChildren(p);
      canvas.dispatchEvent(new Event('input', { bubbles: true }));

      (document.getElementById('revise-btn') as HTMLButtonElement).click();
      await vi.waitFor(() => {
        expect(banner.hidden).toBe(false);
        expect(banner.getAttribute('data-variant')).toBe('success');
      });

      // Mouse sobre o banner pausa o desaparecimento automático
      banner.dispatchEvent(new MouseEvent('mouseenter'));
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(banner.hidden).toBe(false);

      // Ao retirar o mouse, desaparece automaticamente após o tempo configurado
      banner.dispatchEvent(new MouseEvent('mouseleave'));
      await vi.waitFor(() => {
        expect(banner.hidden).toBe(true);
      });

      // Notificação de erro permanece fixa até ação do usuário
      shouldFail = true;
      p.textContent = 'Outro texto amanha.';
      canvas.dispatchEvent(new Event('input', { bubbles: true }));
      (document.getElementById('revise-btn') as HTMLButtonElement).click();

      await vi.waitFor(() => {
        expect(banner.hidden).toBe(false);
        expect(banner.getAttribute('data-variant')).toBe('error');
      });
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(banner.hidden).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('alterna entre modo claro e modo escuro pelo botão da barra superior e persiste o tema', async () => {
    const saveThemeSpy = vi.fn(() => Promise.resolve());
    const client = createMockClient({
      getPublicConfig: () => Promise.resolve(createPublicConfig({ themeMode: 'light' })),
      saveThemeMode: saveThemeSpy,
    });

    const cleanup = await initializeEditorPage({
      doc: document,
      win: window,
      client,
      initialAutoSaveEnabled: false,
      spellcheckDebounceMs: 5_000,
    });

    try {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      const toggleBtn = document.getElementById('theme-toggle-btn') as HTMLButtonElement;
      toggleBtn.click();
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(saveThemeSpy).toHaveBeenCalledWith('dark');

      toggleBtn.click();
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(saveThemeSpy).toHaveBeenCalledWith('light');
    } finally {
      cleanup();
    }
  });
});
