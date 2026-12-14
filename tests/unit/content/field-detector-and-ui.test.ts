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
    expect(badge.textContent).toBe('1');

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

    // Após debounce do novo texto, preview faz skip com backoff e mantém o offline (1) sem exibir erro
    await vi.waitFor(
      () => {
        expect(aiPreviewSpy).toHaveBeenCalledTimes(2);
      },
      { timeout: 1_500 }
    );
    expect(badge.textContent).toBe('1');
    expect(popover.hidden).toBe(true);

    cleanup();
  });
});
