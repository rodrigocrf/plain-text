// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://app.exemplo.com.br/editor" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok } from '@/core/errors/app-error';
import { SHADOW_HOST_TAG } from '@/content/field-detector';
import {
  captureFieldSnapshot,
  hasFieldChangedSinceSnapshot,
  readContentEditableText,
} from '@/content/field-snapshot';
import { initializeContentScript, type OnboardingStorage } from '@/content/index';
import { applyFieldReplacement, isManagedRichEditor } from '@/content/text-applier';
import { UndoManager } from '@/content/undo-manager';

function mockVisibleRect(el: HTMLElement): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: 40,
    y: 80,
    width: 360,
    height: 120,
    top: 80,
    right: 400,
    bottom: 200,
    left: 40,
    toJSON: () => ({}),
  });
}

function createSeenOnboardingStorage(): OnboardingStorage {
  return {
    hasSeenTooltip: () => Promise.resolve(true),
    markTooltipSeen: () => Promise.resolve(),
  };
}

function getOpenShadowRoot(): ShadowRoot {
  const host = document.querySelector(SHADOW_HOST_TAG);
  if (!host?.shadowRoot) {
    throw new Error('ShadowRoot aberto não encontrado.');
  }
  return host.shadowRoot;
}

describe('text-applier, undo-manager e concorrência', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    document.querySelector(SHADOW_HOST_TAG)?.remove();
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('substitui texto em textarea preservando quebras de linha, disparando input/change e permitindo desfazer', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai amanha\n\nTudo bem';
    document.body.appendChild(textarea);
    textarea.setSelectionRange(6, 6);

    const inputSpy = vi.fn();
    const changeSpy = vi.fn();
    textarea.addEventListener('input', inputSpy);
    textarea.addEventListener('change', changeSpy);

    const snapshot = captureFieldSnapshot(textarea);
    const undoManager = new UndoManager();
    undoManager.captureBeforeApply(textarea, snapshot);

    const applied = await applyFieldReplacement(
      textarea,
      snapshot,
      'Nós vamos amanhã.\n\nTudo bem?'
    );
    expect(applied.ok).toBe(true);
    expect(textarea.value).toBe('Nós vamos amanhã.\n\nTudo bem?');
    expect(inputSpy).toHaveBeenCalledTimes(1);
    expect(changeSpy).toHaveBeenCalledTimes(1);
    expect(textarea.selectionStart).toBe(6);

    expect(await undoManager.undo(textarea)).toBe(true);
    expect(textarea.value).toBe('Nos vai amanha\n\nTudo bem');
  });

  it('substitui apenas o trecho selecionado em input e posiciona o cursor ao final da substituição', async () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = 'Prefixo nos vai amanha sufixo';
    document.body.appendChild(input);
    input.setSelectionRange(8, 22);

    const snapshot = captureFieldSnapshot(input);
    expect(snapshot.hasSelection).toBe(true);
    expect(snapshot.targetText).toBe('nos vai amanha');

    const res = await applyFieldReplacement(input, snapshot, 'nós vamos amanhã');
    expect(res.ok).toBe(true);
    expect(input.value).toBe('Prefixo nós vamos amanhã sufixo');
    expect(input.selectionStart).toBe(8 + 'nós vamos amanhã'.length);
  });

  it('usa execCommand("insertText") como caminho preferencial para preservar Ctrl+Z nativo no Chromium', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Texto errado';
    document.body.appendChild(textarea);

    const execMock = vi.fn((command: string, _showUi: boolean, value: string) => {
      if (command === 'insertText') {
        textarea.value = value;
        return true;
      }
      return false;
    });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: execMock,
    });

    const snapshot = captureFieldSnapshot(textarea);
    const result = await applyFieldReplacement(textarea, snapshot, 'Texto corrigido.');
    expect(result).toEqual({ ok: true, value: { usedNativeUndo: true } });
    expect(execMock).toHaveBeenCalledWith('insertText', false, 'Texto corrigido.');
    expect(textarea.value).toBe('Texto corrigido.');
  });

  it('executa substituição atômica única (sem múltiplos hunks) em editor Lexical (WhatsApp Web) e permite desfazer', async () => {
    const lexicalRoot = document.createElement('div');
    lexicalRoot.setAttribute('contenteditable', 'true');
    lexicalRoot.setAttribute('data-lexical-editor', 'true');
    const p = document.createElement('p');
    const span = document.createElement('span');
    span.setAttribute('data-lexical-text', 'true');
    span.textContent =
      'Ese e um teste do correto ortograficu, o obijetivu e mostra o antis e o depos';
    p.appendChild(span);
    lexicalRoot.appendChild(p);
    document.body.appendChild(lexicalRoot);

    expect(isManagedRichEditor(lexicalRoot)).toBe(true);

    const originalText = span.textContent;
    const correctedText =
      'Esse é um teste do corretor ortográfico; o objetivo é mostrar o antes e o depois.';
    const undoStack: string[] = [];

    const execMock = vi.fn((command: string, _showUi: boolean, value?: string) => {
      if (command === 'insertText' && typeof value === 'string') {
        undoStack.push(span.textContent);
        span.textContent = value;
        return true;
      }
      if (command === 'undo' && undoStack.length > 0) {
        span.textContent = undoStack.pop() ?? '';
        return true;
      }
      return false;
    });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: execMock,
    });

    const snapshot = captureFieldSnapshot(lexicalRoot);
    const undoManager = new UndoManager();
    undoManager.captureBeforeApply(lexicalRoot, snapshot);

    const applied = await applyFieldReplacement(lexicalRoot, snapshot, correctedText);
    expect(applied).toEqual({ ok: true, value: { usedNativeUndo: true } });
    // Exatamente 1 única chamada atômica insertText (jamais múltiplos hunks concatenados)
    expect(execMock).toHaveBeenCalledTimes(1);
    expect(execMock).toHaveBeenCalledWith('insertText', false, correctedText);
    expect(readContentEditableText(lexicalRoot)).toBe(correctedText);

    expect(await undoManager.undo(lexicalRoot)).toBe(true);
    expect(readContentEditableText(lexicalRoot)).toBe(originalText);
  });

  it('preserva marcações <b> e <a> em contenteditable rico não gerenciado e ignora blocos <code>', async () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');

    editor.appendChild(document.createTextNode('Nos '));
    const bold = document.createElement('b');
    bold.textContent = 'negrito';
    editor.appendChild(bold);
    editor.appendChild(document.createTextNode(' e fui amanha '));
    const code = document.createElement('code');
    code.textContent = 'const naoMexer = 1;';
    editor.appendChild(code);
    document.body.appendChild(editor);

    expect(readContentEditableText(editor)).toBe('Nos negrito e fui amanha ');

    const snapshot = captureFieldSnapshot(editor);
    const undoManager = new UndoManager();
    undoManager.captureBeforeApply(editor, snapshot);

    const res = await applyFieldReplacement(editor, snapshot, 'Nós negrito e fui amanhã. ');
    expect(res.ok).toBe(true);
    expect(editor.querySelector('b')?.textContent).toBe('negrito');
    expect(editor.querySelector('code')?.textContent).toBe('const naoMexer = 1;');
    expect(readContentEditableText(editor)).toBe('Nós negrito e fui amanhã. ');

    expect(await undoManager.undo(editor)).toBe(true);
    expect(readContentEditableText(editor)).toBe('Nos negrito e fui amanha ');
    expect(editor.querySelector('b')?.textContent).toBe('negrito');
  });

  it('nunca apaga bloco <code> quando há nó de texto após <code> em contenteditable rico', async () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');

    editor.appendChild(document.createTextNode('Nos '));
    const bold = document.createElement('b');
    bold.textContent = 'negrito';
    editor.appendChild(bold);
    editor.appendChild(document.createTextNode(' e fui amanha '));
    const code = document.createElement('code');
    code.textContent = 'const manter = 1;';
    editor.appendChild(code);
    editor.appendChild(document.createTextNode('\n      '));
    document.body.appendChild(editor);

    const snapshot = captureFieldSnapshot(editor);
    const res = await applyFieldReplacement(editor, snapshot, 'Nós negrito e fui amanhã. ');
    expect(res.ok).toBe(true);
    expect(editor.querySelector('b')?.textContent).toBe('negrito');
    expect(editor.querySelector('code')?.textContent).toBe('const manter = 1;');
    expect(editor.textContent).toContain('amanhã.');
  });

  it('reconhece reconciliação de editor gerenciado mesmo quando execCommand retorna false por beforeinput.preventDefault()', async () => {
    const lexicalRoot = document.createElement('div');
    lexicalRoot.setAttribute('contenteditable', 'true');
    lexicalRoot.setAttribute('data-lexical-editor', 'true');
    const p = document.createElement('p');
    const span = document.createElement('span');
    span.setAttribute('data-lexical-text', 'true');
    span.textContent = 'Nos vai amanha';
    p.appendChild(span);
    lexicalRoot.appendChild(p);
    document.body.appendChild(lexicalRoot);

    const execMock = vi.fn((command: string, _showUi: boolean, value?: string) => {
      if (command === 'insertText' && typeof value === 'string') {
        span.textContent = value;
        return false;
      }
      return false;
    });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: execMock,
    });

    const snapshot = captureFieldSnapshot(lexicalRoot);
    const res = await applyFieldReplacement(lexicalRoot, snapshot, 'Nós vamos amanhã.');
    expect(res).toEqual({ ok: true, value: { usedNativeUndo: true } });
    expect(execMock).toHaveBeenCalledTimes(1);
    expect(span.textContent).toBe('Nós vamos amanhã.');
  });

  it('remove vírgula incorreta e insere pontuação em contenteditable rico usando execCommand("delete") quando replacement é vazio', async () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.appendChild(document.createTextNode('O sistema, '));
    const bold = document.createElement('b');
    bold.textContent = 'parou';
    editor.appendChild(bold);
    editor.appendChild(document.createTextNode(' ontem mas voltou'));
    document.body.appendChild(editor);

    const commandsCalled: string[] = [];
    const execMock = vi.fn((command: string) => {
      commandsCalled.push(command);
      return false;
    });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: execMock,
    });

    const snapshot = captureFieldSnapshot(editor);
    const res = await applyFieldReplacement(editor, snapshot, 'O sistema parou ontem, mas voltou.');
    expect(res.ok).toBe(true);
    expect(commandsCalled).toContain('delete');
    expect(editor.querySelector('b')?.textContent).toBe('parou');
    expect(readContentEditableText(editor)).toBe('O sistema parou ontem, mas voltou.');
  });

  it('preserva múltiplos parágrafos <p> em contenteditable não gerenciado', async () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    const p1 = document.createElement('p');
    p1.textContent = 'Primeiro paragrafo';
    const p2 = document.createElement('p');
    p2.textContent = 'Segundo paragrafo';
    editor.appendChild(p1);
    editor.appendChild(p2);
    document.body.appendChild(editor);

    const snapshot = captureFieldSnapshot(editor);
    expect(snapshot.targetText).toBe('Primeiro paragrafo\nSegundo paragrafo');

    const res = await applyFieldReplacement(
      editor,
      snapshot,
      'Primeiro parágrafo.\nSegundo parágrafo.'
    );
    expect(res.ok).toBe(true);
    expect(p1.textContent).toBe('Primeiro parágrafo.');
    expect(p2.textContent).toBe('Segundo parágrafo.');
  });

  it('preserva linhas em branco (<p><br></p>) do Lexical/WhatsApp Web idênticas ao textarea e ignora <br> sentinela', () => {
    const lexical = document.createElement('div');
    lexical.setAttribute('contenteditable', 'true');
    lexical.setAttribute('data-lexical-editor', 'true');

    // Editor vazio no Lexical (<p><br></p>) deve ser lido como string vazia
    const emptyP = document.createElement('p');
    emptyP.appendChild(document.createElement('br'));
    lexical.appendChild(emptyP);
    expect(readContentEditableText(lexical)).toBe('');

    // Múltiplos parágrafos separados por <p><br></p> geram exatamente \n\n (idêntico a <textarea>)
    const p1 = document.createElement('p');
    const s1 = document.createElement('span');
    s1.setAttribute('data-lexical-text', 'true');
    s1.textContent = 'Olá pessoal,';
    p1.appendChild(s1);

    const blankP = document.createElement('p');
    blankP.appendChild(document.createElement('br'));

    const p2 = document.createElement('p');
    const s2 = document.createElement('span');
    s2.setAttribute('data-lexical-text', 'true');
    s2.textContent = 'Fazem seis meses.';
    p2.appendChild(s2);
    // <br> sentinela no fim de bloco preenchido não deve criar linha extra
    p2.appendChild(document.createElement('br'));

    lexical.replaceChildren(p1, blankP, p2);
    expect(readContentEditableText(lexical)).toBe('Olá pessoal,\n\nFazem seis meses.');

    // Mutação apenas de zero-width space (\u200B) não acusa conflito de edição concorrente
    const snap = captureFieldSnapshot(lexical);
    s2.textContent = 'Fazem\u200B seis meses.';
    expect(hasFieldChangedSinceSnapshot(lexical, snap)).toBe(false);
  });

  it('detecta edição concorrente durante revisão assíncrona e recusa sobrescrever o campo', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai amanha';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    type RevisionFetchOk = ReturnType<
      typeof ok<{ correctedText: string; correctionCount: number; providerId: 'gemini' }>
    >;
    const deferred: { resolve?: (val: RevisionFetchOk) => void } = {};
    const deferredFetch = vi.fn(
      () =>
        new Promise<RevisionFetchOk>((resolve) => {
          deferred.resolve = resolve;
        })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: createSeenOnboardingStorage(),
      revisionFetcher: deferredFetch,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const trigger = shadow.querySelector<HTMLButtonElement>('[data-plain-text-trigger="true"]');
    const popover = shadow.querySelector<HTMLDivElement>('[role="status"]');

    const initialSnapshot = captureFieldSnapshot(textarea);
    trigger?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(deferredFetch).toHaveBeenCalledTimes(1);
    });

    textarea.value = 'Nos vai amanha e tambem depois';
    expect(hasFieldChangedSinceSnapshot(textarea, initialSnapshot)).toBe(true);

    deferred.resolve?.(
      ok({
        correctedText: 'Nós vamos amanhã.',
        correctionCount: 3,
        providerId: 'gemini',
      })
    );

    await vi.waitFor(() => {
      expect(trigger?.getAttribute('data-state')).toBe('error');
    });

    expect(textarea.value).toBe('Nos vai amanha e tambem depois');
    expect(popover?.textContent).toContain('O texto mudou durante a revisão');

    cleanup();
  });

  it('executa fluxo completo duplo clique -> aplica texto -> clica Desfazer restaurando original', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai amanha';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: createSeenOnboardingStorage(),
      revisionFetcher: () =>
        Promise.resolve(
          ok({
            correctedText: 'Nós vamos amanhã.',
            correctionCount: 3,
            providerId: 'gemini',
          })
        ),
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const trigger = shadow.querySelector<HTMLButtonElement>('[data-plain-text-trigger="true"]');
    const undoBtn = shadow.querySelector<HTMLButtonElement>('[data-action="undo"]');

    trigger?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger?.getAttribute('data-state')).toBe('success');
    });

    expect(textarea.value).toBe('Nós vamos amanhã.');
    expect(undoBtn?.hidden).toBe(false);

    undoBtn?.click();
    await vi.waitFor(() => {
      expect(textarea.value).toBe('Nos vai amanha');
    });
    expect(trigger?.getAttribute('data-state')).toBe('idle');

    cleanup();
  });

  it('reconhece os principais editores ricos gerenciados da web (DeepL, ProseMirror, Quill, Slate, Draft.js, Notion, CKEditor 5, Froala, Trix, Gutenberg)', () => {
    const cases: Array<{ readonly label: string; readonly create: () => HTMLElement }> = [
      {
        label: 'DeepL <d-textarea>',
        create: () => {
          const wrapper = document.createElement('d-textarea');
          const inner = document.createElement('div');
          inner.setAttribute('contenteditable', 'true');
          inner.setAttribute('spellcheck', 'false');
          const p = document.createElement('p');
          p.setAttribute('_d-id', '4');
          p.textContent = 'Nos vai testar';
          inner.appendChild(p);
          wrapper.appendChild(inner);
          document.body.appendChild(wrapper);
          return inner;
        },
      },
      {
        label: 'ProseMirror / TipTap / ChatGPT / Claude / Jira',
        create: () => {
          const el = document.createElement('div');
          el.className = 'ProseMirror';
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
      {
        label: 'Quill / Slack / Gemini',
        create: () => {
          const el = document.createElement('div');
          el.className = 'ql-editor';
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
      {
        label: 'Slate / Discord',
        create: () => {
          const el = document.createElement('div');
          el.setAttribute('contenteditable', 'true');
          el.setAttribute('data-slate-editor', 'true');
          return el;
        },
      },
      {
        label: 'Draft.js / X',
        create: () => {
          const el = document.createElement('div');
          el.className = 'public-DraftEditor-content';
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
      {
        label: 'Notion leaf root',
        create: () => {
          const el = document.createElement('div');
          el.setAttribute('contenteditable', 'true');
          el.setAttribute('data-content-editable-leaf', 'true');
          return el;
        },
      },
      {
        label: 'CKEditor 5',
        create: () => {
          const el = document.createElement('div');
          el.className = 'ck ck-content ck-editor__editable';
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
      {
        label: 'Froala',
        create: () => {
          const el = document.createElement('div');
          el.className = 'fr-element fr-view';
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
      {
        label: 'Trix',
        create: () => {
          const el = document.createElement('trix-editor');
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
      {
        label: 'WordPress Gutenberg',
        create: () => {
          const el = document.createElement('p');
          el.className = 'block-editor-rich-text__editable';
          el.setAttribute('contenteditable', 'true');
          return el;
        },
      },
    ];

    for (const testCase of cases) {
      expect(isManagedRichEditor(testCase.create()), testCase.label).toBe(true);
    }

    // ContentEditable comum (Gmail / Google Keep) continua não gerenciado para preservar formatação inline
    const keepBody = document.createElement('div');
    keepBody.setAttribute('contenteditable', 'true');
    keepBody.setAttribute('role', 'textbox');
    keepBody.setAttribute('aria-label', 'Nota');
    expect(isManagedRichEditor(keepBody)).toBe(false);
  });
});
