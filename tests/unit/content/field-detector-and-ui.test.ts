// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://app.exemplo.com.br/editor" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRevisionError } from '@/core/errors/app-error';
import { detectEligibleField, SHADOW_HOST_TAG } from '@/content/field-detector';
import { initializeContentScript, type OnboardingStorage } from '@/content/index';
import { computeTriggerCoords } from '@/content/ui/trigger-button';

function mockVisibleRect(el: HTMLElement): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: 40,
    y: 80,
    width: 320,
    height: 96,
    top: 80,
    right: 360,
    bottom: 176,
    left: 40,
    toJSON: () => ({}),
  });
}

function createMemoryOnboardingStorage(initialSeen = false): {
  storage: OnboardingStorage;
  markSpy: ReturnType<typeof vi.fn>;
} {
  let seen = initialSeen;
  const markSpy = vi.fn(() => {
    seen = true;
    return Promise.resolve();
  });
  return {
    storage: {
      hasSeenTooltip: () => Promise.resolve(seen),
      markTooltipSeen: markSpy,
    },
    markSpy,
  };
}

function requireHtmlElement(root: ParentNode, selector: string): HTMLElement {
  const el = root.querySelector(selector);
  if (!(el instanceof HTMLElement)) {
    throw new Error(`Elemento não encontrado: ${selector}`);
  }
  return el;
}

function getOpenShadowRoot(): ShadowRoot {
  const host = document.querySelector(SHADOW_HOST_TAG);
  if (!host?.shadowRoot) {
    throw new Error('ShadowRoot aberto não encontrado no host.');
  }
  return host.shadowRoot;
}

describe('field-detector e UI em Shadow DOM', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    document.querySelector(SHADOW_HOST_TAG)?.remove();
  });

  it('detecta textarea, resolve raiz de contenteditable e bloqueia campos sensíveis sem ler .value', () => {
    const textarea = document.createElement('textarea');
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const detectedTextarea = detectEligibleField(textarea);
    expect(detectedTextarea?.eligibility.allowed).toBe(true);

    const editorRoot = document.createElement('div');
    editorRoot.setAttribute('contenteditable', 'true');
    mockVisibleRect(editorRoot);
    const innerParagraph = document.createElement('p');
    editorRoot.appendChild(innerParagraph);
    document.body.appendChild(editorRoot);

    const detectedEditable = detectEligibleField(innerParagraph);
    expect(detectedEditable?.element).toBe(editorRoot);
    expect(detectedEditable?.eligibility.allowed).toBe(true);

    const passwordInput = document.createElement('input');
    passwordInput.type = 'password';
    mockVisibleRect(passwordInput);
    const valueGetterSpy = vi.fn(() => 'segredo-super-confidencial');
    Object.defineProperty(passwordInput, 'value', { get: valueGetterSpy });
    document.body.appendChild(passwordInput);

    const detectedPassword = detectEligibleField(passwordInput);
    expect(detectedPassword?.eligibility).toEqual({
      allowed: false,
      reason: 'DISALLOWED_INPUT_TYPE',
    });
    expect(valueGetterSpy).not.toHaveBeenCalled();

    const emailInput = document.createElement('input');
    emailInput.type = 'email';
    mockVisibleRect(emailInput);
    document.body.appendChild(emailInput);
    expect(detectEligibleField(emailInput)?.eligibility).toEqual({
      allowed: false,
      reason: 'DISALLOWED_INPUT_TYPE',
    });

    const gdocsWrapper = document.createElement('div');
    gdocsWrapper.className = 'kix-appview-editor';
    const gdocsInner = document.createElement('div');
    gdocsInner.setAttribute('contenteditable', 'true');
    mockVisibleRect(gdocsInner);
    gdocsWrapper.appendChild(gdocsInner);
    document.body.appendChild(gdocsWrapper);
    expect(detectEligibleField(gdocsInner)?.eligibility).toEqual({
      allowed: false,
      reason: 'CANVAS_EDITOR',
    });
  });

  it('usa Shadow DOM closed por padrão em produção e não muta estilos inline do campo', () => {
    const textarea = document.createElement('textarea');
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(false);
    const cleanup = initializeContentScript({ onboardingStorage: storage });

    const host = document.querySelector(SHADOW_HOST_TAG);
    expect(host).not.toBeNull();
    expect(host?.shadowRoot).toBeNull();

    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(textarea.getAttribute('style')).toBeNull();

    cleanup();
    expect(document.querySelector(SHADOW_HOST_TAG)).toBeNull();
  });

  it('exibe ícone e tooltip na 1ª vez, preserva foco no mousedown e executa ciclo duplo clique -> sucesso -> desfazer', async () => {
    const textarea = document.createElement('textarea');
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage, markSpy } = createMemoryOnboardingStorage(false);
    const onUndo = vi.fn();
    const onRevision = vi.fn(() =>
      Promise.resolve({ ok: true as const, correctionCount: 3, canUndo: true })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      onRevisionRequested: onRevision,
      onUndoRequested: onUndo,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const tooltip = requireHtmlElement(shadow, '[role="tooltip"]');
    const popover = requireHtmlElement(shadow, '[role="status"]');

    expect(trigger.hidden).toBe(false);
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toBe('Dê dois cliques para corrigir');

    const mouseDownEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    trigger.dispatchEvent(mouseDownEvent);
    expect(mouseDownEvent.defaultPrevented).toBe(true);

    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger.getAttribute('data-state')).toBe('success');
    });

    expect(onRevision).toHaveBeenCalledTimes(1);
    expect(markSpy).toHaveBeenCalledTimes(1);
    expect(tooltip.hidden).toBe(true);
    expect(popover.hidden).toBe(false);
    expect(popover.textContent).toContain('3 correções');

    const undoBtn = requireHtmlElement(shadow, '[data-action="undo"]');
    expect(undoBtn.hidden).toBe(false);
    undoBtn.click();
    expect(onUndo).toHaveBeenCalledWith(textarea);
    expect(trigger.getAttribute('data-state')).toBe('idle');

    const passwordInput = document.createElement('input');
    passwordInput.type = 'password';
    mockVisibleRect(passwordInput);
    document.body.appendChild(passwordInput);
    passwordInput.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(trigger.hidden).toBe(true);

    cleanup();
  });

  it('exibe mensagem de erro acionável em pt-BR e botão de configurações para CONSENT_REQUIRED', async () => {
    const textarea = document.createElement('textarea');
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const onOpenOptions = vi.fn();

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      onRevisionRequested: () =>
        Promise.resolve({
          ok: false as const,
          error: createRevisionError('CONSENT_REQUIRED', false),
        }),
      onOpenOptionsRequested: onOpenOptions,
    });

    const shadow = document.querySelector(SHADOW_HOST_TAG)?.shadowRoot;
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = shadow?.querySelector<HTMLButtonElement>('[data-plain-text-trigger="true"]');
    const popover = shadow?.querySelector<HTMLDivElement>('[role="status"]');
    const optionsBtn = shadow?.querySelector<HTMLButtonElement>('[data-action="options"]');

    trigger?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger?.getAttribute('data-state')).toBe('error');
    });

    expect(popover?.getAttribute('data-variant')).toBe('error');
    expect(popover?.textContent).toContain('termo de privacidade');
    expect(optionsBtn?.hidden).toBe(false);

    optionsBtn?.click();
    expect(onOpenOptions).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('reseta o debounce de duplo clique ao trocar o foco rapidamente entre dois campos', async () => {
    const fieldA = document.createElement('input');
    fieldA.type = 'text';
    fieldA.value = 'Nos vai';
    mockVisibleRect(fieldA);
    document.body.appendChild(fieldA);

    const fieldB = document.createElement('textarea');
    fieldB.value = 'Eles gosta';
    mockVisibleRect(fieldB);
    document.body.appendChild(fieldB);

    const { storage } = createMemoryOnboardingStorage(true);
    const onRevision = vi.fn(() =>
      Promise.resolve({ ok: true as const, correctionCount: 1, canUndo: true })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      onRevisionRequested: onRevision,
    });

    const shadow = getOpenShadowRoot();
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');

    fieldA.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(onRevision).toHaveBeenCalledTimes(1);
    });

    // Troca imediata (< 300ms) para outro campo deve disparar nova revisão sem bloquear pelo debounce anterior
    fieldB.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(onRevision).toHaveBeenCalledTimes(2);
    });

    expect(onRevision).toHaveBeenNthCalledWith(1, fieldA);
    expect(onRevision).toHaveBeenNthCalledWith(2, fieldB);

    cleanup();
  });

  it('posiciona o ícone sempre fora da área de texto (sem cobrir texto em caixas expansíveis)', () => {
    // Simula caixa do WhatsApp Web no rodapé que expandiu para 4 linhas
    const whatsappRect = {
      left: 340,
      right: 1180,
      top: 720,
      bottom: 840,
      width: 840,
      height: 120,
    };
    const coordsAbove = computeTriggerCoords(whatsappRect, 1280, 900);
    expect(coordsAbove).not.toBeNull();
    // Fica estritamente acima da borda superior do campo (nunca dentro de top..bottom)
    expect((coordsAbove?.top ?? 0) + (coordsAbove?.size ?? 0)).toBeLessThanOrEqual(
      whatsappRect.top
    );
    expect(coordsAbove?.left).toBe(whatsappRect.right - 24);

    // Simula barra de busca colada no topo da tela -> inverte para abaixo do campo
    const topBarRect = {
      left: 200,
      right: 700,
      top: 8,
      bottom: 44,
      width: 500,
      height: 36,
    };
    const coordsBelow = computeTriggerCoords(topBarRect, 1280, 900);
    expect(coordsBelow).not.toBeNull();
    expect(coordsBelow?.top).toBeGreaterThanOrEqual(topBarRect.bottom);
  });

  it('exibe badge de contagem de erros e aplica perfil de daltonismo na camada de sublinhados', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Texto com corrije e obijetivu';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const spellcheckSpy = vi.fn(() =>
      Promise.resolve([
        { start: 10, end: 17 },
        { start: 20, end: 29 },
      ])
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialColorVisionProfile: 'tritanopia',
      spellcheckFetcher: spellcheckSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const underlineLayer = requireHtmlElement(shadow, '[data-plain-text-underlines="true"]');

    await vi.waitFor(() => {
      expect(badge.hidden).toBe(false);
    });
    expect(badge.textContent).toBe('2');
    expect(underlineLayer.getAttribute('data-color-profile')).toBe('tritanopia');
    expect(underlineLayer.getAttribute('data-issue-count')).toBe('2');

    cleanup();
  });

  it('aplica marca-texto temporário nos trechos corrigidos respeitando o perfil de daltonismo e limpa ao expirar', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai amanha';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialColorVisionProfile: 'deuteranopia',
      initialRealtimeSpellcheckEnabled: false,
      highlightDurationMs: 120,
      revisionFetcher: () =>
        Promise.resolve({
          ok: true as const,
          value: {
            correctedText: 'Nós vamos amanhã.',
            correctionCount: 3,
            providerId: 'gemini' as const,
          },
        }),
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const highlightLayer = requireHtmlElement(shadow, '[data-plain-text-highlights="true"]');

    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(highlightLayer.getAttribute('data-highlight-count')).toBe('3');
    });
    expect(highlightLayer.getAttribute('data-color-profile')).toBe('deuteranopia');

    await vi.waitFor(() => {
      expect(highlightLayer.getAttribute('data-highlight-count')).toBe('0');
    });

    cleanup();
  });

  it('dispara pré-aquecimento (warmup) no pointerenter do botão com throttle e usa translate3d no scroll sem recriar SVGs', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Texto com corrije';
    let top = 120;
    vi.spyOn(textarea, 'getBoundingClientRect').mockImplementation(() => ({
      x: 40,
      y: top,
      width: 320,
      height: 96,
      top,
      right: 360,
      bottom: top + 96,
      left: 40,
      toJSON: () => ({}),
    }));
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const warmupSpy = vi.fn(() => Promise.resolve(true));
    const spellcheckSpy = vi.fn(() => Promise.resolve([{ start: 10, end: 17 }]));
    const computedStyleSpy = vi.spyOn(window, 'getComputedStyle');

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      warmupRequester: warmupSpy,
      spellcheckFetcher: spellcheckSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const underlineLayer = requireHtmlElement(shadow, '[data-plain-text-underlines="true"]');

    await vi.waitFor(() => {
      expect(underlineLayer.getAttribute('data-issue-count')).toBe('1');
    });

    // Hover dispara warmup 1x e aplica throttle em hovers imediatos
    trigger.dispatchEvent(new Event('pointerenter'));
    trigger.dispatchEvent(new Event('pointerenter'));
    expect(warmupSpy).toHaveBeenCalledTimes(1);

    // Scroll translada a camada via GPU (translate3d) sem chamar getComputedStyle novamente
    const styleCallsBeforeScroll = computedStyleSpy.mock.calls.length;
    top = 60;
    window.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => {
      expect(underlineLayer.style.transform).toBe('translate3d(0px, -60px, 0)');
    });
    expect(computedStyleSpy.mock.calls.length).toBe(styleCallsBeforeScroll);

    computedStyleSpy.mockRestore();
    cleanup();
  });

  it('atualiza sublinhados e badge com a pré-análise por IA sem abrir popover, descarta respostas obsoletas e sincroniza contagem após duplo clique', async () => {
    const original =
      'A solução mais barata seria instalar 2 cartuchos paralelos, porém, não recomendamos a utilização de insumos paralelos e consequentimente não os vendemos.';
    const corrected =
      'A solução mais barata seria instalar 2 cartuchos paralelos; porém, não recomendamos a utilização de insumos paralelos e, consequentemente, não os vendemos.';

    const textarea = document.createElement('textarea');
    textarea.value = original;
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const offlineSpy = vi.fn(() => Promise.resolve([{ start: 118, end: 134 }]));
    const aiPreviewSpy = vi.fn(() =>
      Promise.resolve({
        source: 'ai' as const,
        issues: [
          { start: 49, end: 59 },
          { start: 116, end: 117 },
          { start: 118, end: 134 },
        ],
      })
    );
    const revisionSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: {
          correctedText: corrected,
          correctionCount: 4,
          providerId: 'gemini' as const,
        },
      })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 25,
      aiPreviewDebounceMs: 25,
      spellcheckFetcher: offlineSpy,
      aiPreviewFetcher: aiPreviewSpy,
      revisionFetcher: revisionSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const popover = requireHtmlElement(shadow, '[role="status"]');
    const underlineLayer = requireHtmlElement(shadow, '[data-plain-text-underlines="true"]');

    // Primeiro aparece o offline (1), depois a pré-análise por IA eleva para os 3 erros completos sem abrir popover
    await vi.waitFor(() => {
      expect(badge.textContent).toBe('3');
    });
    expect(underlineLayer.getAttribute('data-issue-count')).toBe('3');
    expect(popover.hidden).toBe(true);
    expect(aiPreviewSpy).toHaveBeenCalledTimes(1);

    // Ao aplicar com duplo clique, popover reporta exatamente 3 correções (paridade com o badge) e não redispara pré-análise
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger.getAttribute('data-state')).toBe('success');
    });
    expect(textarea.value).toBe(corrected);
    expect(popover.textContent).toContain('3 correções');

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(aiPreviewSpy).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('mantém sublinhados offline em fallback silencioso e descarta pré-análise por IA se o usuário voltar a digitar', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Texto com corrije aqui';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    let resolvePendingPreview:
      | ((res: {
          readonly source: 'ai';
          readonly issues: readonly { readonly start: number; readonly end: number }[];
        }) => void)
      | undefined;

    const { storage } = createMemoryOnboardingStorage(true);
    const offlineSpy = vi.fn(() => Promise.resolve([{ start: 10, end: 17 }]));
    const aiPreviewSpy = vi.fn(
      (text: string) =>
        new Promise<{
          readonly source: 'ai' | 'skipped';
          readonly issues: readonly { readonly start: number; readonly end: number }[];
          readonly retryAfterMs?: number;
        }>((resolve) => {
          if (text === 'Texto com corrije aqui') {
            resolvePendingPreview = resolve;
            return;
          }
          resolve({ source: 'skipped', issues: [], retryAfterMs: 5_000 });
        })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 10,
      aiPreviewDebounceMs: 250,
      spellcheckFetcher: offlineSpy,
      aiPreviewFetcher: aiPreviewSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const popover = requireHtmlElement(shadow, '[role="status"]');
    await vi.waitFor(() => {
      expect(aiPreviewSpy).toHaveBeenCalledTimes(1);
    });
    expect(badge.textContent).toBe('1+');
    expect(badge.getAttribute('data-badge-mode')).toBe('partial');

    // Usuário volta a digitar enquanto a 1ª pré-análise ainda está em voo
    textarea.value = 'Texto com corrije editado';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    // A resposta antiga da IA chega depois da edição -> deve ser descartada sem alterar a contagem
    resolvePendingPreview?.({
      source: 'ai',
      issues: [
        { start: 0, end: 5 },
        { start: 10, end: 17 },
        { start: 18, end: 22 },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(badge.textContent).not.toBe('3');
    expect(popover.hidden).toBe(true);

    // Após debounce do novo texto, preview faz skip com backoff e mantém contagem parcial (1+) sem abrir popover de erro
    await vi.waitFor(
      () => {
        expect(aiPreviewSpy).toHaveBeenCalledTimes(2);
      },
      { timeout: 1_500 }
    );
    expect(badge.textContent).toBe('1+');
    expect(badge.getAttribute('data-badge-mode')).toBe('partial');
    expect(popover.hidden).toBe(true);

    cleanup();
  });

  it('detecta mutações DOM de editores Lexical sem evento input nativo, reagenda após backoff e reseta estado error ao editar', async () => {
    const lexical = document.createElement('div');
    lexical.setAttribute('contenteditable', 'true');
    lexical.setAttribute('data-lexical-editor', 'true');
    mockVisibleRect(lexical);
    document.body.appendChild(lexical);

    const original =
      'Esse contato é do setor de manutenção, amigo, vou te enviar o contato do setor de vendas.';
    let previewCalls = 0;
    const aiPreviewSpy = vi.fn(() => {
      previewCalls += 1;
      if (previewCalls === 1) {
        return Promise.resolve({
          source: 'skipped' as const,
          issues: [],
          retryAfterMs: 35,
        });
      }
      const amigoStart = original.indexOf('amigo,');
      return Promise.resolve({
        source: 'ai' as const,
        issues: [{ start: amigoStart, end: amigoStart + 'amigo,'.length }],
      });
    });

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 15,
      aiPreviewDebounceMs: 25,
      aiPreviewSentenceEndDebounceMs: 15,
      spellcheckFetcher: () => Promise.resolve([]),
      aiPreviewFetcher: aiPreviewSpy,
      onRevisionRequested: () =>
        Promise.resolve({
          ok: false as const,
          error: createRevisionError('NETWORK_ERROR', true),
        }),
    });

    const shadow = getOpenShadowRoot();
    lexical.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');

    // Simula reconciliação Lexical após beforeinput.preventDefault() (SEM disparar evento input)
    const p = document.createElement('p');
    const span = document.createElement('span');
    span.setAttribute('data-lexical-text', 'true');
    span.textContent = original;
    p.appendChild(span);
    lexical.replaceChildren(p);

    // 1ª pré-análise faz skip com backoff curto -> reagenda automaticamente e exibe badge 1
    await vi.waitFor(
      () => {
        expect(badge.hidden).toBe(false);
        expect(badge.textContent).toBe('1');
      },
      { timeout: 1_500 }
    );
    expect(aiPreviewSpy).toHaveBeenCalledTimes(2);

    // Mutação apenas de atributo/classe sem alterar texto NÃO deve disparar nova chamada
    span.setAttribute('data-dummy', '1');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(aiPreviewSpy).toHaveBeenCalledTimes(2);

    // Simula erro transitório no duplo clique -> botão entra em 'error' e oculta badge; editar volta para 'idle'
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger.getAttribute('data-state')).toBe('error');
    });
    expect(badge.hidden).toBe(true);

    span.textContent = `${original} Obrigado.`;
    await vi.waitFor(
      () => {
        expect(trigger.getAttribute('data-state')).toBe('idle');
        expect(badge.hidden).toBe(false);
      },
      { timeout: 1_500 }
    );

    cleanup();
  });

  it('antecipa a pré-análise por IA imediatamente no pointerenter do ícone quando ainda pendente', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai chegar';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const aiPreviewSpy = vi.fn(() =>
      Promise.resolve({
        source: 'ai' as const,
        issues: [
          { start: 0, end: 3 },
          { start: 4, end: 7 },
        ],
      })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 5_000,
      aiPreviewDebounceMs: 5_000,
      spellcheckFetcher: () => Promise.resolve([]),
      aiPreviewFetcher: aiPreviewSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');

    expect(aiPreviewSpy).toHaveBeenCalledTimes(0);
    trigger.dispatchEvent(new Event('pointerenter'));

    await vi.waitFor(() => {
      expect(badge.textContent).toBe('2');
    });
    expect(aiPreviewSpy).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('exibe caixa flutuante com breve descrição ao passar o cursor sobre o trecho com erro e mantém segurança contra XSS', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Cartuchos paralelos, e <img src=x onerror=alert(1)>';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const rectByOffset = new Map<number, DOMRect>([
      [10, new DOMRect(60, 110, 75, 18)],
      [23, new DOMRect(150, 110, 140, 18)],
    ]);
    const getClientRectsSpy = vi
      .spyOn(Range.prototype, 'getClientRects')
      .mockImplementation(function (this: Range) {
        const rect = rectByOffset.get(this.startOffset);
        const list = rect ? [rect] : [];
        const domRectList: DOMRectList = {
          length: list.length,
          item: (index: number) => list[index] ?? null,
          [Symbol.iterator]: () => list[Symbol.iterator](),
        };
        for (let i = 0; i < list.length; i += 1) {
          domRectList[i] = list[i] ?? new DOMRect();
        }
        return domRectList;
      });

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      spellcheckFetcher: () =>
        Promise.resolve([
          {
            start: 10,
            end: 20,
            description: 'Trocar vírgula por ponto e vírgula',
            suggestion: 'paralelos;',
          },
          {
            start: 23,
            end: 51,
            description: 'Corrigir ortografia ou concordância',
            suggestion: '<script>alert(2)</script>',
          },
        ]),
    });

    try {
      const shadow = getOpenShadowRoot();
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      const underlineLayer = requireHtmlElement(shadow, '[data-plain-text-underlines="true"]');
      const issueCard = requireHtmlElement(shadow, '[data-plain-text-issue-card="true"]');
      await vi.waitFor(() => {
        expect(underlineLayer.getAttribute('data-issue-count')).toBe('2');
      });
      expect(issueCard.hidden).toBe(true);

      // Hover sobre o 1º trecho errado -> exibe caixa flutuante com descrição e sugestão
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 90, clientY: 120 })
      );
      expect(issueCard.hidden).toBe(false);
      expect(issueCard.getAttribute('data-mode')).toBe('hover');
      expect(issueCard.textContent).toContain('paralelos,');
      expect(issueCard.textContent).toContain('paralelos;');
      expect(issueCard.textContent).toContain('Trocar vírgula por ponto e vírgula');

      // Mousedown dentro do card preserva foco no campo
      const cardMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      issueCard.dispatchEvent(cardMouseDown);
      expect(cardMouseDown.defaultPrevented).toBe(true);

      // Hover sobre o 2º trecho com payload HTML malicioso -> renderizado apenas como texto (0 nós img/script)
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 180, clientY: 120 })
      );
      expect(issueCard.textContent).toContain('<img src=x onerror=alert(1)>');
      expect(issueCard.textContent).toContain('<script>alert(2)</script>');
      expect(issueCard.querySelector('img')).toBeNull();
      expect(issueCard.querySelector('script')).toBeNull();

      // Move o cursor para fora dos trechos -> oculta após o pequeno atraso de saída
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 5, clientY: 5 })
      );
      await vi.waitFor(() => {
        expect(issueCard.hidden).toBe(true);
      });
    } finally {
      getClientRectsSpy.mockRestore();
      cleanup();
    }
  });

  it('mostra resumo do que será corrigido em 1 clique no ícone, atualiza com IA ao vivo, fecha com Escape/fora e não dispara em duplo clique', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Cartuchos paralelos, e consequentimente';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    let resolveAiPreview:
      | ((res: {
          readonly source: 'ai';
          readonly issues: readonly {
            readonly start: number;
            readonly end: number;
            readonly description?: string;
            readonly suggestion?: string;
          }[];
        }) => void)
      | undefined;

    const { storage } = createMemoryOnboardingStorage(true);
    const onRevision = vi.fn(() =>
      Promise.resolve({ ok: true as const, correctionCount: 2, canUndo: true })
    );
    const aiPreviewSpy = vi.fn(
      () =>
        new Promise<{
          readonly source: 'ai';
          readonly issues: readonly {
            readonly start: number;
            readonly end: number;
            readonly description?: string;
            readonly suggestion?: string;
          }[];
        }>((resolve) => {
          resolveAiPreview = resolve;
        })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 5_000,
      spellcheckFetcher: () =>
        Promise.resolve([
          {
            start: 23,
            end: 39,
            description: 'Possível erro de ortografia ou acentuação',
          },
        ]),
      aiPreviewFetcher: aiPreviewSpy,
      onRevisionRequested: onRevision,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const issueCard = requireHtmlElement(shadow, '[data-plain-text-issue-card="true"]');

    await vi.waitFor(() => {
      expect(badge.textContent).toBe('1+');
    });
    expect(badge.getAttribute('data-badge-mode')).toBe('partial');

    // 1 clique no ícone abre a caixa flutuante com a descrição local, aviso de análise e aciona pré-análise por IA
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await vi.waitFor(() => {
      expect(issueCard.hidden).toBe(false);
    });
    expect(issueCard.getAttribute('data-mode')).toBe('summary');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(issueCard.textContent).toContain('1 ajuste sugerido');
    expect(issueCard.textContent).toContain('Pré-análise por IA em andamento');
    expect(issueCard.textContent).toContain('Possível erro de ortografia ou acentuação');
    expect(onRevision).not.toHaveBeenCalled();

    // Quando a pré-análise por IA responde enquanto o resumo está aberto, atualiza a lista ao vivo e fecha badge final
    resolveAiPreview?.({
      source: 'ai',
      issues: [
        {
          start: 10,
          end: 20,
          description: 'Trocar vírgula por ponto e vírgula',
          suggestion: 'paralelos;',
        },
        {
          start: 23,
          end: 39,
          description: 'Corrigir ortografia ou concordância',
          suggestion: 'consequentemente',
        },
      ],
    });
    await vi.waitFor(() => {
      expect(issueCard.textContent).toContain('2 ajustes sugeridos');
    });
    expect(badge.textContent).toBe('2');
    expect(badge.getAttribute('data-badge-mode')).toBe('final');
    expect(issueCard.textContent).toContain('Trocar vírgula por ponto e vírgula');
    expect(issueCard.textContent).toContain('paralelos;');
    expect(issueCard.textContent).toContain('consequentemente');

    // Novo 1 clique no ícone fecha o resumo (toggle)
    trigger.click();
    expect(issueCard.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Reabre e fecha via tecla Escape
    trigger.click();
    expect(issueCard.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(issueCard.hidden).toBe(true);

    // Reabre e fecha ao clicar fora (no próprio campo)
    trigger.click();
    expect(issueCard.hidden).toBe(false);
    textarea.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(issueCard.hidden).toBe(true);

    // Duplo clique cancela o temporizador de 1 clique e aplica revisão sem abrir o resumo
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(onRevision).toHaveBeenCalledTimes(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(issueCard.hidden).toBe(true);

    cleanup();
  });

  it('restaura resultado já validado pela IA ao sair e voltar para o mesmo campo sem piscar falso positivo offline', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Ajuste no componente termofusor concluído.';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const offlineSpy = vi.fn(() =>
      Promise.resolve([
        {
          start: 21,
          end: 31,
          description: 'Possível erro de ortografia ou acentuação',
        },
      ])
    );
    const aiPreviewSpy = vi.fn(() => Promise.resolve({ source: 'ai' as const, issues: [] }));

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 15,
      aiPreviewDebounceMs: 15,
      spellcheckFetcher: offlineSpy,
      aiPreviewFetcher: aiPreviewSpy,
    });

    const shadow = getOpenShadowRoot();
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const underlineLayer = requireHtmlElement(shadow, '[data-plain-text-underlines="true"]');

    // 1º foco: offline acusa falso positivo, mas IA valida e zera erros
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await vi.waitFor(() => {
      expect(aiPreviewSpy).toHaveBeenCalledTimes(1);
    });
    expect(badge.hidden).toBe(true);
    expect(underlineLayer.getAttribute('data-issue-count')).toBe('0');
    const offlineCallsAfterFirstFocus = offlineSpy.mock.calls.length;

    // Sai do campo (clica fora) e retorna para o mesmo campo sem alterar texto
    textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 40));

    // Restaura instantaneamente do WeakMap da IA: zero novo offline flash e zero nova chamada de IA
    expect(offlineSpy).toHaveBeenCalledTimes(offlineCallsAfterFirstFocus);
    expect(aiPreviewSpy).toHaveBeenCalledTimes(1);
    expect(badge.hidden).toBe(true);
    expect(underlineLayer.getAttribute('data-issue-count')).toBe('0');

    cleanup();
  });

  it('exibe o ícone no WhatsApp Web (Lexical) já focado na carga, com nome contendo rg/pin e recupera foco após troca de janela ou blur externo', () => {
    const lexical = document.createElement('div');
    lexical.id = ':rg0:';
    lexical.setAttribute('contenteditable', 'true');
    lexical.setAttribute('role', 'textbox');
    lexical.setAttribute('data-lexical-editor', 'true');
    lexical.setAttribute('data-target', 'compose-box');
    lexical.setAttribute('aria-label', 'Digite para Sérgio (Campinas)');
    lexical.setAttribute('spellcheck', 'true');
    mockVisibleRect(lexical);
    document.body.appendChild(lexical);

    // Simula campo já focado antes de o content script inicializar em document_idle
    lexical.focus();
    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
    });

    const shadow = getOpenShadowRoot();
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    expect(trigger.hidden).toBe(false);

    // Blur de outro elemento não relacionado (ex.: item da lista de chats) não oculta o ícone
    const chatListItem = document.createElement('button');
    document.body.appendChild(chatListItem);
    chatListItem.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(trigger.hidden).toBe(false);

    // Remoção acidental do host pelo SPA é recuperada automaticamente ao atualizar posição
    const host = document.querySelector(SHADOW_HOST_TAG);
    host?.remove();
    expect(document.querySelector(SHADOW_HOST_TAG)).toBeNull();
    lexical.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(document.querySelector(SHADOW_HOST_TAG)).not.toBeNull();
    expect(trigger.hidden).toBe(false);

    // Troca de janela (focusout no campo ativo) oculta, e retorno via window.focus reexibe
    lexical.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(trigger.hidden).toBe(true);
    window.dispatchEvent(new Event('focus'));
    expect(trigger.hidden).toBe(false);

    // Também recupera imediatamente ao digitar (evento input) se activeField tiver sido perdido
    lexical.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(trigger.hidden).toBe(true);
    lexical.dispatchEvent(new Event('input', { bubbles: true }));
    expect(trigger.hidden).toBe(false);

    cleanup();
  });

  it('detecta campo editável dentro de Shadow DOM aberto da página hospedeira', () => {
    const wrapper = document.createElement('div');
    const openShadow = wrapper.attachShadow({ mode: 'open' });
    const innerTextarea = document.createElement('textarea');
    innerTextarea.value = 'Nos vai testar';
    mockVisibleRect(innerTextarea);
    openShadow.appendChild(innerTextarea);
    document.body.appendChild(wrapper);

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
    });

    const shadow = getOpenShadowRoot();
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    innerTextarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(trigger.hidden).toBe(false);

    cleanup();
  });

  it('exibe selo visual de texto sem erros no ícone após a correção, mantém ao refocar e oculta ao desfazer ou editar', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai amanha';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialColorVisionProfile: 'protanopia',
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 15,
      aiPreviewDebounceMs: 15,
      spellcheckFetcher: (text) =>
        Promise.resolve(text.includes('amanha') ? [{ start: 8, end: 14 }] : []),
      aiPreviewFetcher: (text) =>
        Promise.resolve({
          source: 'ai' as const,
          issues: text.includes('amanha')
            ? [
                { start: 0, end: 3 },
                { start: 4, end: 7 },
                { start: 8, end: 14 },
              ]
            : [],
        }),
      revisionFetcher: () =>
        Promise.resolve({
          ok: true as const,
          value: {
            correctedText: 'Nós vamos amanhã.',
            correctionCount: 3,
            providerId: 'gemini' as const,
          },
        }),
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const errorBadge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const cleanBadge = requireHtmlElement(shadow, '[data-plain-text-clean-badge="true"]');
    const issueCard = requireHtmlElement(shadow, '[data-plain-text-issue-card="true"]');

    // Antes da correção: selo de contagem de erros visível e selo limpo oculto
    await vi.waitFor(() => {
      expect(errorBadge.textContent).toBe('3');
    });
    expect(errorBadge.hidden).toBe(false);
    expect(cleanBadge.hidden).toBe(true);
    expect(trigger.getAttribute('data-clean')).toBeNull();

    // Duplo clique aplica a correção -> ícone exibe identificação visual de texto sem erros com tema acessível
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger.getAttribute('data-state')).toBe('success');
    });
    expect(trigger.getAttribute('data-clean')).toBe('true');
    expect(errorBadge.hidden).toBe(true);
    expect(cleanBadge.hidden).toBe(false);
    expect(cleanBadge.getAttribute('data-color-profile')).toBe('protanopia');
    expect(cleanBadge.getAttribute('data-clean-color')).toBe('#b45309');
    expect(trigger.getAttribute('aria-label')).toContain('sem erros');
    expect(trigger.title).toContain('sem erros');

    // 1 clique no ícone limpo abre o resumo confirmando "Texto sem erros"
    trigger.click();
    expect(issueCard.hidden).toBe(false);
    expect(issueCard.textContent).toContain('Texto sem erros');
    expect(issueCard.textContent).toContain('Nenhum erro encontrado neste texto.');
    trigger.click();

    // Sair e voltar para o mesmo campo corrigido preserva a indicação de texto sem erros
    textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(trigger.getAttribute('data-clean')).toBe('true');
    expect(cleanBadge.hidden).toBe(false);

    // Editar o texto limpa o indicador imediatamente até nova verificação
    textarea.value = 'Nós vamos amanhã cedo';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(trigger.getAttribute('data-clean')).toBeNull();
    expect(cleanBadge.hidden).toBe(true);

    // Reaplica e testa Desfazer -> remove selo limpo e volta para os erros
    textarea.value = 'Nos vai amanha';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(cleanBadge.hidden).toBe(false);
    });
    const undoBtn = requireHtmlElement(shadow, '[data-action="undo"]');
    undoBtn.click();
    expect(trigger.getAttribute('data-clean')).toBeNull();
    expect(cleanBadge.hidden).toBe(true);

    cleanup();
  });

  it('não exibe selo de texto sem erros após correção parcial quando ainda restam erros no restante do texto', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai. Eles gosta.';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 15,
      spellcheckFetcher: () => Promise.resolve([{ start: 14, end: 19 }]),
      aiPreviewFetcher: () =>
        Promise.resolve({ source: 'ai' as const, issues: [{ start: 14, end: 19 }] }),
      onRevisionRequested: () =>
        Promise.resolve({
          ok: true as const,
          correctionCount: 1,
          canUndo: true,
          wasPartialSelection: true,
          appliedFullText: 'Nós vamos. Eles gosta.',
        }),
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const errorBadge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const cleanBadge = requireHtmlElement(shadow, '[data-plain-text-clean-badge="true"]');

    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(errorBadge.hidden).toBe(false);
    });
    expect(errorBadge.textContent).toBe('1');
    expect(cleanBadge.hidden).toBe(true);
    expect(trigger.getAttribute('data-clean')).toBeNull();

    cleanup();
  });

  it('mantém paridade entre WhatsApp Web (Lexical com \\u200B/&nbsp;/<p><br></p>) e textarea, não descarta IA após mutação invisível e retenta ao clicar após falha transitória', async () => {
    const lexical = document.createElement('div');
    lexical.setAttribute('contenteditable', 'true');
    lexical.setAttribute('data-lexical-editor', 'true');
    mockVisibleRect(lexical);

    const p1 = document.createElement('p');
    const s1 = document.createElement('span');
    s1.setAttribute('data-lexical-text', 'true');
    s1.textContent = 'Olá\u00A0pessoal,';
    p1.appendChild(s1);
    const blankP = document.createElement('p');
    blankP.appendChild(document.createElement('br'));
    const p2 = document.createElement('p');
    const s2 = document.createElement('span');
    s2.setAttribute('data-lexical-text', 'true');
    s2.textContent = 'Fazem seis meses com relatóios.';
    p2.appendChild(s2);
    lexical.append(p1, blankP, p2);
    document.body.appendChild(lexical);

    const expectedCanonical = 'Olá pessoal,\n\nFazem seis meses com relatóios.';
    let resolveAi:
      | ((res: {
          readonly source: 'ai';
          readonly issues: readonly { readonly start: number; readonly end: number }[];
        }) => void)
      | undefined;
    let aiCallCount = 0;

    const spellcheckSpy = vi.fn((text: string) => {
      const relStart = text.indexOf('relatóios');
      return Promise.resolve([{ start: relStart, end: relStart + 'relatóios'.length }]);
    });
    const aiPreviewSpy = vi.fn(() => {
      aiCallCount += 1;
      if (aiCallCount === 1) {
        return Promise.resolve({
          source: 'skipped' as const,
          issues: [],
          retryAfterMs: 3_500,
        });
      }
      return new Promise<{
        readonly source: 'ai';
        readonly issues: readonly { readonly start: number; readonly end: number }[];
      }>((resolve) => {
        resolveAi = resolve;
      });
    });

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 15,
      aiPreviewDebounceMs: 15,
      spellcheckFetcher: spellcheckSpy,
      aiPreviewFetcher: aiPreviewSpy,
    });

    const shadow = getOpenShadowRoot();
    lexical.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');

    await vi.waitFor(() => {
      expect(aiPreviewSpy).toHaveBeenCalledTimes(1);
    });
    expect(spellcheckSpy).toHaveBeenCalledWith(expectedCanonical);
    expect(aiPreviewSpy).toHaveBeenCalledWith(expectedCanonical);
    expect(badge.textContent).toBe('1+');
    expect(badge.getAttribute('data-badge-mode')).toBe('partial');

    // 1 clique no ícone após falha transitória dispara nova tentativa imediata sem precisar clicar fora/voltar
    trigger.click();
    await vi.waitFor(() => {
      expect(aiPreviewSpy).toHaveBeenCalledTimes(2);
    });

    // Lexical insere um zero-width space (\u200B) durante a chamada da IA (ex.: autolink de URL)
    s2.textContent = 'Fazem\u200B seis meses com relatóios.';

    // Resposta da IA chega com 3 erros e NÃO deve ser descartada pela mutação invisível
    const fazemStart = expectedCanonical.indexOf('Fazem');
    const relStart = expectedCanonical.indexOf('relatóios');
    resolveAi?.({
      source: 'ai',
      issues: [
        { start: 0, end: 3 },
        { start: fazemStart, end: fazemStart + 5 },
        { start: relStart, end: relStart + 'relatóios'.length },
      ],
    });

    await vi.waitFor(() => {
      expect(badge.textContent).toBe('3');
      expect(badge.getAttribute('data-badge-mode')).toBe('final');
    });

    cleanup();
  });

  it('usa o resultado do preview da IA como fonte única no duplo clique (0 chamadas extras) e restaura cache ao desfazer', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai chegar amanha';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const aiPreviewSpy = vi.fn(() =>
      Promise.resolve({
        source: 'ai' as const,
        correctedText: 'Nós vamos chegar amanhã.',
        issues: [
          { start: 0, end: 3, suggestion: 'Nós' },
          { start: 4, end: 7, suggestion: 'vamos' },
          { start: 15, end: 21, suggestion: 'amanhã.' },
        ],
      })
    );
    const revisionSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: {
          correctedText: 'Texto divergente que nunca deve ser chamado.',
          correctionCount: 9,
          providerId: 'gemini' as const,
        },
      })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 10,
      spellcheckFetcher: () => Promise.resolve([]),
      aiPreviewFetcher: aiPreviewSpy,
      revisionFetcher: revisionSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const popover = requireHtmlElement(shadow, '[role="status"]');

    await vi.waitFor(() => {
      expect(badge.textContent).toBe('3');
      expect(badge.getAttribute('data-badge-mode')).toBe('final');
    });

    // Duplo clique aplica diretamente o correctedText do preview em RAM sem chamar revisionFetcher
    trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(trigger.getAttribute('data-state')).toBe('success');
    });
    expect(revisionSpy).not.toHaveBeenCalled();
    expect(textarea.value).toBe('Nós vamos chegar amanhã.');
    expect(popover.textContent).toContain('3 correções');

    // Desfazer restaura o texto original e recupera o preview em RAM sem nova chamada de IA
    const undoBtn = requireHtmlElement(shadow, '[data-action="undo"]');
    undoBtn.click();
    await vi.waitFor(() => {
      expect(textarea.value).toBe('Nos vai chegar amanha');
      expect(badge.textContent).toBe('3');
    });
    expect(aiPreviewSpy).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('exibe badge de análise ("…") enquanto IA verifica texto sem erros locais e alerta no card quando preview sofre rate limit', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Aceito mas não concordo com você.';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    let resolveFirstAi:
      | ((res: {
          readonly source: 'skipped';
          readonly issues: readonly [];
          readonly skipReason: 'rate_limited';
          readonly retryAfterMs: number;
        }) => void)
      | undefined;

    const { storage } = createMemoryOnboardingStorage(true);
    const aiPreviewSpy = vi.fn(
      () =>
        new Promise<{
          readonly source: 'skipped';
          readonly issues: readonly [];
          readonly skipReason: 'rate_limited';
          readonly retryAfterMs: number;
        }>((resolve) => {
          resolveFirstAi = resolve;
        })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 10,
      spellcheckFetcher: () => Promise.resolve([]),
      aiPreviewFetcher: aiPreviewSpy,
    });

    const shadow = getOpenShadowRoot();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
    const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
    const issueCard = requireHtmlElement(shadow, '[data-plain-text-issue-card="true"]');

    // Enquanto IA está pendente/em voo e local=0, exibe "…" em vez de fingir texto limpo
    await vi.waitFor(() => {
      expect(aiPreviewSpy).toHaveBeenCalledTimes(1);
    });
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('…');
    expect(badge.getAttribute('data-badge-mode')).toBe('analyzing');

    // Quando preview sofre rate limit com backoff longo (> limite de auto-retry), card exibe aviso claro
    resolveFirstAi?.({
      source: 'skipped',
      issues: [],
      skipReason: 'rate_limited',
      retryAfterMs: 90_000,
    });
    await vi.waitFor(() => {
      expect(badge.hidden).toBe(true);
    });

    trigger.click();
    expect(issueCard.hidden).toBe(false);
    const notice = requireHtmlElement(issueCard, '[data-plain-text-issue-notice="true"]');
    expect(notice.getAttribute('data-variant')).toBe('warning');
    expect(notice.textContent).toContain('pausa temporária');

    cleanup();
  });

  it('detecta Google Tradutor e DeepL mesmo com spellcheck="false" e continua bloqueando <input spellcheck="false">, CodeMirror e xterm', () => {
    // Google Tradutor: <textarea class="er8xn" spellcheck="false" autocomplete="off" role="combobox">
    const gtranslate = document.createElement('textarea');
    gtranslate.className = 'er8xn';
    gtranslate.setAttribute('aria-label', 'Texto de origem');
    gtranslate.setAttribute('autocomplete', 'off');
    gtranslate.setAttribute('spellcheck', 'false');
    gtranslate.setAttribute('role', 'combobox');
    mockVisibleRect(gtranslate);
    document.body.appendChild(gtranslate);
    expect(detectEligibleField(gtranslate)?.eligibility).toEqual({ allowed: true });

    // DeepL: <d-textarea><div contenteditable="true" spellcheck="false" data-content="true" data-gramm="false">
    const dTextarea = document.createElement('d-textarea');
    dTextarea.setAttribute('data-testid', 'translator-source-input');
    const deeplEditable = document.createElement('div');
    deeplEditable.setAttribute('contenteditable', 'true');
    deeplEditable.setAttribute('role', 'textbox');
    deeplEditable.setAttribute('spellcheck', 'false');
    deeplEditable.setAttribute('data-content', 'true');
    deeplEditable.setAttribute('data-gramm', 'false');
    mockVisibleRect(deeplEditable);
    dTextarea.appendChild(deeplEditable);
    document.body.appendChild(dTextarea);
    expect(detectEligibleField(deeplEditable)?.eligibility).toEqual({ allowed: true });

    // <input type="text" spellcheck="false"> continua bloqueado (identificadores/códigos técnicos)
    const techInput = document.createElement('input');
    techInput.type = 'text';
    techInput.setAttribute('spellcheck', 'false');
    mockVisibleRect(techInput);
    document.body.appendChild(techInput);
    expect(detectEligibleField(techInput)?.eligibility).toEqual({
      allowed: false,
      reason: 'SPELLCHECK_DISABLED',
    });

    // CodeMirror 5 e xterm.js continuam bloqueados como editores de código
    const cm5 = document.createElement('div');
    cm5.className = 'CodeMirror';
    const cmTextarea = document.createElement('textarea');
    cmTextarea.setAttribute('spellcheck', 'false');
    mockVisibleRect(cmTextarea);
    cm5.appendChild(cmTextarea);
    document.body.appendChild(cm5);
    expect(detectEligibleField(cmTextarea)?.eligibility).toEqual({
      allowed: false,
      reason: 'CODE_EDITOR',
    });

    const xterm = document.createElement('div');
    xterm.className = 'xterm';
    const xtermTa = document.createElement('textarea');
    xtermTa.className = 'xterm-helper-textarea';
    mockVisibleRect(xtermTa);
    xterm.appendChild(xtermTa);
    document.body.appendChild(xterm);
    expect(detectEligibleField(xtermTa)?.eligibility).toEqual({
      allowed: false,
      reason: 'CODE_EDITOR',
    });
  });

  it('impede que cliques e duplos cliques no ícone fechem modais click-outside (Google Keep) e monta host dentro de <dialog open>', async () => {
    // 1. Simula modal estilo Google Keep com listeners click-outside em document (capture + bubble)
    const keepModal = document.createElement('div');
    keepModal.setAttribute('role', 'dialog');
    keepModal.setAttribute('aria-modal', 'true');
    const keepBody = document.createElement('div');
    keepBody.setAttribute('contenteditable', 'true');
    keepBody.setAttribute('role', 'textbox');
    keepBody.setAttribute('aria-label', 'Nota');
    keepBody.textContent = 'Nos vai amanha';
    mockVisibleRect(keepBody);
    keepModal.appendChild(keepBody);
    document.body.appendChild(keepModal);

    let modalClosedCount = 0;
    const closeIfOutside = (event: Event): void => {
      if (!(event.target instanceof Node) || !keepModal.contains(event.target)) {
        modalClosedCount += 1;
      }
    };
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click'] as const) {
      document.addEventListener(type, closeIfOutside, true);
      document.addEventListener(type, closeIfOutside, false);
    }

    const { storage } = createMemoryOnboardingStorage(true);
    const onRevision = vi.fn(() =>
      Promise.resolve({ ok: true as const, correctionCount: 3, canUndo: true })
    );
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      onRevisionRequested: onRevision,
    });

    try {
      const shadow = getOpenShadowRoot();
      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      keepBody.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(trigger.hidden).toBe(false);

      // Dispara sequência real de ponteiro/mouse (composed: true) no botão -> shield bloqueia antes de document!
      trigger.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, cancelable: true, composed: true })
      );
      const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
      trigger.dispatchEvent(md);
      expect(md.defaultPrevented).toBe(true);
      trigger.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, cancelable: true, composed: true })
      );
      trigger.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 })
      );
      trigger.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, cancelable: true, composed: true, detail: 2 })
      );

      await vi.waitFor(() => {
        expect(onRevision).toHaveBeenCalledTimes(1);
      });
      expect(modalClosedCount).toBe(0);

      // 2. <dialog open> nativo (HTML5 Top Layer): host monta dentro do <dialog> e retorna a <html> ao desfocar
      const nativeDialog = document.createElement('dialog');
      nativeDialog.setAttribute('open', '');
      const dialogTextarea = document.createElement('textarea');
      dialogTextarea.value = 'Nos vai testar';
      mockVisibleRect(dialogTextarea);
      nativeDialog.appendChild(dialogTextarea);
      document.body.appendChild(nativeDialog);

      dialogTextarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      const host = document.querySelector(SHADOW_HOST_TAG);
      expect(host?.parentElement).toBe(nativeDialog);

      dialogTextarea.dispatchEvent(
        new FocusEvent('focusout', { bubbles: true, relatedTarget: null })
      );
      expect(host?.parentElement).toBe(document.documentElement);
    } finally {
      for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click'] as const) {
        document.removeEventListener(type, closeIfOutside, true);
        document.removeEventListener(type, closeIfOutside, false);
      }
      cleanup();
    }
  });

  it('exibe identificação visual de verificação no ícone apenas após a pausa na digitação, interrompe se o usuário voltar a digitar e limpa ao concluir', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = '';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const pendingResolvers: Array<
      (res: {
        readonly source: 'ai';
        readonly issues: readonly { readonly start: number; readonly end: number }[];
      }) => void
    > = [];

    const aiPreviewSpy = vi.fn(
      () =>
        new Promise<{
          readonly source: 'ai';
          readonly issues: readonly { readonly start: number; readonly end: number }[];
        }>((resolve) => {
          pendingResolvers.push(resolve);
        })
    );

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialColorVisionProfile: 'deuteranopia',
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 60,
      aiPreviewDebounceMs: 80,
      aiPreviewSentenceEndDebounceMs: 60,
      spellcheckFetcher: () => Promise.resolve([]),
      aiPreviewFetcher: aiPreviewSpy,
    });

    try {
      const shadow = getOpenShadowRoot();
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');
      const cleanBadge = requireHtmlElement(shadow, '[data-plain-text-clean-badge="true"]');

      // 1. Durante a digitação ativa (antes da pausa), o ícone permanece calmo sem spinner nem badge "…"
      textarea.value = 'Aceito mas';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      expect(trigger.getAttribute('data-analyzing')).toBeNull();
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).toBeNull();
      expect(badge.hidden).toBe(true);

      // 2. Após a pausa na digitação, a verificação inicia e o ícone exibe spinner + estilo temático + badge "…"
      await vi.waitFor(() => {
        expect(aiPreviewSpy).toHaveBeenCalledTimes(1);
      });
      expect(trigger.getAttribute('data-analyzing')).toBe('true');
      expect(trigger.getAttribute('data-color-profile')).toBe('deuteranopia');
      expect(trigger.getAttribute('data-checking-color')).toBe('#6d28d9');
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).not.toBeNull();
      expect(badge.hidden).toBe(false);
      expect(badge.textContent).toBe('…');
      expect(badge.getAttribute('data-badge-mode')).toBe('analyzing');
      expect(cleanBadge.hidden).toBe(true);
      expect(trigger.getAttribute('aria-label')).toContain('verificando erros');
      expect(trigger.title).toContain('verificando erros');

      // 3. Se o usuário voltar a digitar durante a verificação, o indicador de verificação é cancelado imediatamente
      textarea.value = 'Aceito, mas não concordo.';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      expect(trigger.getAttribute('data-analyzing')).toBeNull();
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).toBeNull();
      expect(badge.hidden).toBe(true);

      // Resposta antiga da 1ª chamada é descartada sem reativar nem alterar estado
      pendingResolvers[0]?.({ source: 'ai', issues: [{ start: 0, end: 6 }] });

      // 4. Após nova pausa (fim de frase), o indicador volta a aparecer e transita para texto sem erros ao concluir
      await vi.waitFor(() => {
        expect(aiPreviewSpy).toHaveBeenCalledTimes(2);
      });
      expect(trigger.getAttribute('data-analyzing')).toBe('true');
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).not.toBeNull();

      pendingResolvers[1]?.({ source: 'ai', issues: [] });
      await vi.waitFor(() => {
        expect(trigger.getAttribute('data-analyzing')).toBeNull();
      });
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).toBeNull();
      expect(badge.hidden).toBe(true);
      expect(trigger.getAttribute('data-clean')).toBe('true');
      expect(cleanBadge.hidden).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('mantém spinner de verificação no ícone junto ao badge parcial (1+) e também exibe identificação visual na verificação somente offline', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Texto com corrije e virgula errada.';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    let resolveAi:
      | ((res: {
          readonly source: 'ai';
          readonly issues: readonly { readonly start: number; readonly end: number }[];
        }) => void)
      | undefined;

    const { storage } = createMemoryOnboardingStorage(true);
    const cleanupAiMode = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: true,
      initialRealtimeAiPreviewEnabled: true,
      aiPreviewFocusDelayMs: 30,
      aiPreviewDebounceMs: 30,
      spellcheckFetcher: () => Promise.resolve([{ start: 10, end: 17 }]),
      aiPreviewFetcher: () =>
        new Promise((resolve) => {
          resolveAi = resolve;
        }),
    });

    try {
      const shadow = getOpenShadowRoot();
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');

      // Quando offline já encontrou 1 erro e a IA está verificando após a pausa: ícone animado + badge "1+"
      await vi.waitFor(() => {
        expect(trigger.getAttribute('data-analyzing')).toBe('true');
      });
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).not.toBeNull();
      expect(badge.hidden).toBe(false);
      expect(badge.textContent).toBe('1+');
      expect(badge.getAttribute('data-badge-mode')).toBe('partial');
      expect(trigger.getAttribute('aria-label')).toContain('verificando erros');
      expect(trigger.getAttribute('aria-label')).toContain('1 possível ajuste');

      resolveAi?.({
        source: 'ai',
        issues: [
          { start: 10, end: 17 },
          { start: 20, end: 27 },
        ],
      });
      await vi.waitFor(() => {
        expect(trigger.getAttribute('data-analyzing')).toBeNull();
      });
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).toBeNull();
      expect(badge.textContent).toBe('2');
      expect(badge.getAttribute('data-badge-mode')).toBe('final');
    } finally {
      cleanupAiMode();
    }

    // Modo somente offline (sem IA em tempo real): exibe indicador visual enquanto spellcheckFetcher roda após pausa
    let resolveOffline:
      ((spans: readonly { readonly start: number; readonly end: number }[]) => void) | undefined;
    const offlineOnlySpy = vi.fn(
      () =>
        new Promise<readonly { readonly start: number; readonly end: number }[]>((resolve) => {
          resolveOffline = resolve;
        })
    );
    const cleanupOffline = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialHasConsent: false,
      initialRealtimeAiPreviewEnabled: false,
      spellcheckFetcher: offlineOnlySpy,
    });

    try {
      const shadow = getOpenShadowRoot();
      textarea.value = 'Texto com corrije';
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      const badge = requireHtmlElement(shadow, '[data-plain-text-badge="true"]');

      await vi.waitFor(() => {
        expect(offlineOnlySpy).toHaveBeenCalledTimes(1);
      });
      expect(trigger.getAttribute('data-analyzing')).toBe('true');
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).not.toBeNull();
      expect(trigger.getAttribute('aria-label')).toContain('verificando erros');
      expect(badge.hidden).toBe(true);

      resolveOffline?.([{ start: 10, end: 17 }]);
      await vi.waitFor(() => {
        expect(trigger.getAttribute('data-analyzing')).toBeNull();
      });
      expect(shadow.querySelector('[data-plain-text-checking-icon="true"]')).toBeNull();
      expect(badge.hidden).toBe(false);
      expect(badge.textContent).toBe('1');
      expect(badge.getAttribute('data-badge-mode')).toBe('final');
    } finally {
      cleanupOffline();
    }
  });

  it('aciona a correção com a tecla Tab por padrão sem perder foco, libera Tab em campo vazio ou já sem erros e respeita Shift+Tab/campos sensíveis', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = '';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const passwordInput = document.createElement('input');
    passwordInput.type = 'password';
    passwordInput.value = 'Nos vai senha';
    mockVisibleRect(passwordInput);
    document.body.appendChild(passwordInput);

    const { storage, markSpy } = createMemoryOnboardingStorage(false);
    const revisionSpy = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        value: {
          correctedText: 'Nós vamos amanhã.',
          correctionCount: 3,
          providerId: 'gemini' as const,
        },
      })
    );

    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      revisionFetcher: revisionSpy,
    });

    try {
      const shadow = getOpenShadowRoot();
      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      expect(trigger.getAttribute('aria-label')).toContain('Tab');

      // 1. Campo vazio: Tab NÃO é interceptado para permitir navegação normal entre campos
      const emptyTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(emptyTab);
      expect(emptyTab.defaultPrevented).toBe(false);
      expect(revisionSpy).not.toHaveBeenCalled();

      // 2. Campo com texto + Shift+Tab: não dispara correção (mantém navegação reversa)
      textarea.value = 'Nos vai amanha';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      const shiftTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(shiftTab);
      expect(shiftTab.defaultPrevented).toBe(false);
      expect(revisionSpy).not.toHaveBeenCalled();

      // 3. Campo com texto + Tab puro: intercepta, corrige e marca onboarding como visto
      const tabToFix = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(tabToFix);
      expect(tabToFix.defaultPrevented).toBe(true);
      await vi.waitFor(() => {
        expect(trigger.getAttribute('data-state')).toBe('success');
      });
      expect(revisionSpy).toHaveBeenCalledTimes(1);
      expect(markSpy).toHaveBeenCalledTimes(1);
      expect(textarea.value).toBe('Nós vamos amanhã.');
      expect(trigger.getAttribute('data-clean')).toBe('true');

      // 4. Após texto validado sem erros (data-clean="true"), novo Tab passa livre para avançar no formulário
      const tabAfterClean = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(tabAfterClean);
      expect(tabAfterClean.defaultPrevented).toBe(false);
      expect(revisionSpy).toHaveBeenCalledTimes(1);

      // 5. Campo sensível (password) nunca aciona correção com Tab
      passwordInput.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      const pwdTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      passwordInput.dispatchEvent(pwdTab);
      expect(pwdTab.defaultPrevented).toBe(false);
      expect(revisionSpy).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it('respeita tecla de atalho personalizada (Alt+Enter / F2) e opção desativada no content script', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai testar atalho';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const onRevision = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        correctionCount: 2,
        canUndo: true,
        appliedFullText: 'Nós vamos testar o atalho.',
      })
    );

    const cleanupCustom = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      initialCorrectionShortcut: 'Alt+Enter',
      onRevisionRequested: onRevision,
    });

    try {
      const shadow = getOpenShadowRoot();
      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(trigger.getAttribute('aria-label')).toContain('Alt+Enter');

      // Tab não dispara quando o usuário escolheu Alt+Enter
      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(tabEvent);
      expect(tabEvent.defaultPrevented).toBe(false);
      expect(onRevision).not.toHaveBeenCalled();

      // Alt+Enter dispara a correção imediatamente
      const altEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(altEnter);
      expect(altEnter.defaultPrevented).toBe(true);
      await vi.waitFor(() => {
        expect(onRevision).toHaveBeenCalledTimes(1);
      });
    } finally {
      cleanupCustom();
    }

    // Modo desativado: nenhum atalho dispara, somente 2 cliques no ícone
    onRevision.mockClear();
    const cleanupDisabled = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      initialCorrectionShortcut: 'disabled',
      onRevisionRequested: onRevision,
    });

    try {
      const shadow = getOpenShadowRoot();
      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(trigger.getAttribute('aria-label')).not.toContain('Tab');

      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(tabEvent);
      expect(tabEvent.defaultPrevented).toBe(false);
      expect(onRevision).not.toHaveBeenCalled();

      trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => {
        expect(onRevision).toHaveBeenCalledTimes(1);
      });
    } finally {
      cleanupDisabled();
    }
  });

  it('aciona correção por atalho personalizado de mouse (Mouse 4) suprimindo mouseup/auxclick e exibe balão flutuante discreto com curta duração', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Nos vai testar mouse';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const onRevision = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        correctionCount: 2,
        canUndo: true,
        appliedFullText: 'Nós vamos testar o mouse.',
      })
    );

    // 1. Balão flutuante discreto aparece por curta duração acima do ícone e não repete no mesmo campo
    const cleanupHint = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      initialCorrectionShortcut: 'Tab',
      shortcutHintDurationMs: 260,
      onRevisionRequested: onRevision,
    });

    try {
      const shadow = getOpenShadowRoot();
      const hintBubble = requireHtmlElement(shadow, '[data-plain-text-shortcut-hint="true"]');

      // Aguarda onboardingStorage resolver antes de focar
      await new Promise((resolve) => setTimeout(resolve, 10));
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      expect(hintBubble.hidden).toBe(false);
      expect(hintBubble.textContent).toBe('Ou aperte Tab para corrigir');
      expect(hintBubble.getAttribute('aria-hidden')).toBe('true');

      // Desaparece automaticamente após a curta duração configurada
      await vi.waitFor(
        () => {
          expect(hintBubble.hidden).toBe(true);
        },
        { timeout: 1_000 }
      );

      // Refocar o mesmo campo não incomoda exibindo o balão novamente
      textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(hintBubble.hidden).toBe(true);
    } finally {
      cleanupHint();
    }

    // 2. Atalho personalizado de mouse (Mouse 4 -> button: 3) mostra "Ou use Mouse 4 para corrigir" e corrige sem navegar
    const cleanupMouse = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      initialCorrectionShortcut: 'custom',
      initialCustomCorrectionShortcut: {
        kind: 'mouse',
        button: 3,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      },
      shortcutHintDurationMs: 2_000,
      onRevisionRequested: onRevision,
    });

    try {
      const shadow = getOpenShadowRoot();
      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      const hintBubble = requireHtmlElement(shadow, '[data-plain-text-shortcut-hint="true"]');

      await new Promise((resolve) => setTimeout(resolve, 10));
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      expect(trigger.getAttribute('aria-label')).toContain('Mouse 4');
      expect(hintBubble.hidden).toBe(false);
      expect(hintBubble.textContent).toBe('Ou use Mouse 4 para corrigir');

      const md = new MouseEvent('mousedown', { button: 3, bubbles: true, cancelable: true });
      textarea.dispatchEvent(md);
      expect(md.defaultPrevented).toBe(true);
      expect(hintBubble.hidden).toBe(true);

      const mu = new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
      textarea.dispatchEvent(mu);
      expect(mu.defaultPrevented).toBe(true);

      const aux = new MouseEvent('auxclick', { button: 3, bubbles: true, cancelable: true });
      textarea.dispatchEvent(aux);
      expect(aux.defaultPrevented).toBe(true);

      await vi.waitFor(() => {
        expect(onRevision).toHaveBeenCalledTimes(1);
      });
    } finally {
      cleanupMouse();
    }
  });

  it('oferece ação contextual "Expandir no Editor" no card de 1 clique e "Abrir no Editor" no erro TEXT_TOO_LONG', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Texto inicial escrito em um campo pequeno do site.';
    mockVisibleRect(textarea);
    document.body.appendChild(textarea);

    const { storage } = createMemoryOnboardingStorage(true);
    const openEditorSpy = vi.fn();
    const cleanup = initializeContentScript({
      shadowMode: 'open',
      onboardingStorage: storage,
      initialRealtimeSpellcheckEnabled: false,
      onOpenEditorRequested: openEditorSpy,
      onRevisionRequested: () =>
        Promise.resolve({
          ok: false as const,
          error: createRevisionError('TEXT_TOO_LONG', false),
        }),
    });

    try {
      const shadow = getOpenShadowRoot();
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

      const trigger = requireHtmlElement(shadow, '[data-plain-text-trigger="true"]');
      const issueCard = requireHtmlElement(shadow, '[data-plain-text-issue-card="true"]');
      const popover = requireHtmlElement(shadow, '[role="status"]');

      // 1 clique no ícone abre card de resumo com botão contextual "Expandir no Editor"
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      expect(issueCard.hidden).toBe(false);
      const cardEditorBtn = requireHtmlElement(issueCard, '[data-action="open-editor"]');
      expect(cardEditorBtn.textContent).toBe('Expandir no Editor');
      cardEditorBtn.click();
      expect(openEditorSpy).toHaveBeenNthCalledWith(
        1,
        'Texto inicial escrito em um campo pequeno do site.'
      );
      expect(issueCard.hidden).toBe(true);

      // Erro TEXT_TOO_LONG exibe ação direta "Abrir no Editor" no popover de erro
      trigger.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => {
        expect(trigger.getAttribute('data-state')).toBe('error');
      });
      const popoverEditorBtn = requireHtmlElement(popover, '[data-action="open-editor"]');
      expect(popoverEditorBtn.hidden).toBe(false);
      popoverEditorBtn.click();
      expect(openEditorSpy).toHaveBeenNthCalledWith(
        2,
        'Texto inicial escrito em um campo pequeno do site.'
      );
    } finally {
      cleanup();
    }
  });
});
