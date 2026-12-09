---
name: text-field-integration
description: Padroniza a detecção e manipulação segura de campos de texto (input, textarea, contenteditable e editores ricos), renderização do ícone flutuante e tooltip em Shadow DOM com Vanilla TypeScript, feedback visual (carregando, sucesso, erro) e preservação de cursor, formatação e Ctrl+Z nativo. Use ao implementar detecção de foco, posicionamento do ícone, substituição de texto ou mecanismo de desfazer no content script.
---

# Integração Segura com Campos de Texto e Shadow DOM

## Objetivo

Oferecer uma experiência fluida e confiável em sites reais (incluindo SPAs em React/Vue e editores ricos) usando Vanilla TypeScript + Shadow DOM, sem vazar estilos, sem quebrar a formatação da página e preservando a posição do cursor e o `Ctrl+Z` nativo sempre que possível.

## Quando usar

- Ao detectar foco em `input`, `textarea` ou `contenteditable`.
- Ao renderizar e posicionar o ícone de revisão no canto direito do campo e o tooltip educativo da primeira vez.
- Ao substituir o texto original pelo texto revisado mantendo cursor, eventos de framework e histórico de undo.
- Ao implementar feedback visual de estado (`idle`, `loading`, `success`, `error`) e botão/atalho de desfazer.

## Instruções passo a passo

1. **Filtre o campo antes de qualquer leitura:** ao capturar `focusin` (em fase de captura ou delegação no `document`), verifique primeiro se o elemento é editável e **não** é sensível (usando as regras de `extension-security-hardening`).
2. **Monte a UI em um único host Shadow DOM reaproveitável:**
   - Crie um container customizado (ex.: `<ext-proofreader-host>`) anexado ao `document.documentElement` com `attachShadow({ mode: 'closed' })` (ou `'open'` sob flag de teste E2E).
   - Posicione o ícone no canto direito interno do campo usando `getBoundingClientRect()`, atualizando em `scroll`, `resize` e `ResizeObserver` com `requestAnimationFrame`.
   - Exiba o tooltip educativo apenas na primeira utilização (flag `hasSeenOnboardingTooltip` em `chrome.storage.local`).
3. **Dispare a revisão apenas no duplo clique (`dblclick`) no ícone:** previna `mousedown` padrão no ícone (`event.preventDefault()`) para não roubar o foco do campo de texto.
4. **Capture snapshot antes da chamada assíncrona:** guarde o texto original, `selectionStart`/`selectionEnd` (ou `Range` em `contenteditable`) e um hash/comparação do conteúdo. Se o usuário editar o campo enquanto a IA responde, **não** sobrescreva silenciosamente — informe conflito ou ofereça aplicar manualmente.
5. **Substitua o texto preservando `Ctrl+Z` e formatação:** siga as estratégias de `references/rich-editors-compatibility.md` (priorizando `document.execCommand('insertText')` com seleção controlada onde suportado para manter o undo nativo, e `setRangeText` + `InputEvent` em inputs controlados por React/Vue).
6. **Forneça fallback de desfazer e feedback visual acessível:**
   - Após aplicar a correção, mantenha em memória volátil (apenas para a sessão da aba, descartado ao descarregar) o último snapshot por elemento (`WeakMap<HTMLElement, UndoEntry>`) para permitir desfazer caso o site bloqueie `Ctrl+Z` nativo.
   - Use `aria-live="polite"` no feedback de estado (carregando, sucesso, erro) e ícones SVG criados via `document.createElementNS`.

## Proibições

- **Nunca** use `innerHTML` ou `outerHTML` para substituir conteúdo em `contenteditable` ou renderizar o ícone/tooltip.
- **Nunca** altere estilos inline (`element.style.*`) do campo de texto da página (como `padding-right` ou `border`) — a UI da extensão flutua no Shadow DOM sem mutar o layout do site.
- **Nunca** sobrescreva o texto se o usuário continuou digitando durante a requisição assíncrona.
- **Nunca** persista o histórico de undo em `chrome.storage` (deve existir apenas em `WeakMap` na RAM da aba).

## Exemplos (Certo vs. Errado)

### Certo — Preservar foco no campo ao clicar no ícone e usar `WeakMap` para undo
```ts
triggerButton.addEventListener('mousedown', (event) => {
  event.preventDefault(); // Mantém foco e seleção no campo da página
});

const undoHistory = new WeakMap<HTMLElement, { previousText: string }>();
undoHistory.set(targetField, { previousText: originalText });
```

### Errado — Mutar `innerHTML` e roubar foco da página
```ts
// ❌ Quebra formatação/event listeners, cria risco de XSS e destrói Ctrl+Z
targetField.innerHTML = correctedText;
```

## Checklist de verificação

- [ ] Ícone e tooltip vivem dentro de Shadow DOM isolado, sem mutar estilos do campo hospedeiro.
- [ ] Tooltip educativo aparece apenas na primeira vez e respeita acessibilidade (`role="tooltip"`, `aria-live`).
- [ ] Clicar/dar duplo clique no ícone não remove o foco do campo de texto.
- [ ] Edições concorrentes feitas pelo usuário durante o carregamento são detectadas e não sobrescritas.
- [ ] A substituição preserva `Ctrl+Z` nativo quando suportado e oferece fallback em `WeakMap` na RAM.
- [ ] Nenhuma operação usa `innerHTML` ou persiste texto do usuário em storage.
