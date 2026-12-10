# ADR-0003: Estratégia de Substituição de Texto, Preservação de Undo e Compatibilidade com Editores

- **Data:** 2026-12-09
- **Status:** Aceito (validado em E2E Chromium real e WhatsApp Web na Fase 6)

## Contexto

A extensão precisa substituir o texto corrigido (campo completo ou seleção parcial) em `input`, `textarea` e `contenteditable` (incluindo SPAs em React/Vue/Angular e editores ricos), satisfazendo simultaneamente:

1. Preservação do `Ctrl+Z` / `Cmd+Z` nativo do navegador.
2. Compatibilidade com componentes controlados de frameworks (que ignoram mutações diretas de `.value` sem setter nativo + eventos `input`/`change`).
3. Preservação de quebras de linha, espaços, formatação inline (`<b>`, `<i>`, `<a>`) e posição aproximada do cursor.
4. Proibição absoluta de `innerHTML`/`outerHTML` (prevenção de XSS e preservação de listeners internos dos editores).
5. Proteção contra edição concorrente durante chamadas assíncronas e exclusão de editores canvas (ex.: Google Docs) e editores de código.

## Decisão

### 1. Estratégia para `<input>` e `<textarea>`

1. **Caminho preferencial (preserva `Ctrl+Z` nativo e dispara `input` em React/Vue):**
   - Garantir foco no elemento alvo e selecionar exatamente o intervalo alvo (`selectionStart..selectionEnd` para seleção parcial, ou `0..value.length` para texto completo).
   - Executar `document.execCommand('insertText', false, correctedText)`. No Chromium (Chrome e Edge), essa operação registra o passo na pilha nativa de undo e dispara eventos nativos reconhecidos por React, Vue e Angular.
   - Verificar imediatamente se o valor do campo corresponde ao resultado esperado.
2. **Fallback controlado (quando `execCommand` retorna `false` ou não aplica o valor):**
   - Invocar o setter nativo do protótipo correspondente (`HTMLInputElement.prototype` ou `HTMLTextAreaElement.prototype` via `Object.getOwnPropertyDescriptor(..., 'value')?.set`), aplicando a substituição no intervalo alvo.
   - Disparar `new InputEvent('input', { bubbles: true, cancelable: false, inputType: 'insertReplacementText', data: correctedText })` seguido de `new Event('change', { bubbles: true })`.
3. **Preservação do cursor:**
   - Para seleção parcial: posicionar cursor ao final do trecho substituído (`rangeStart + correctedText.length`).
   - Para texto completo: mapear deslocamento relativo clamped em `[0, correctedText.length]` e restaurar com `setSelectionRange`.

### 2. Estratégia para `contenteditable` e editores ricos

1. **Nunca usar `innerHTML` ou `outerHTML`.**
2. **Seleção parcial ativa dentro do campo:**
   - Restaurar o `Range` salvo no snapshot (após confirmar ausência de edição concorrente) e aplicar via `document.execCommand('insertText', false, correctedText)`. Editores como ProseMirror, Lexical, Quill e Gmail interceptam o evento `beforeinput` (`insertText`) gerado pelo Chromium e atualizam estado interno + histórico de undo de forma consistente.
3. **Revisão de campo inteiro em `contenteditable`:**
   - **Editores gerenciados por estado virtual (Lexical / WhatsApp Web, Draft.js / X, Slate, ProseMirror / Notion, Quill / LinkedIn):** nunca aplicar múltiplos hunks síncronos no DOM (o Lexical sincroniza `window.getSelection()` de forma assíncrona via `selectionchange`, o que faz substituições síncronas subsequentes concatenarem no cursor antigo). Em vez disso, executar **substituição atômica única assíncrona**: focar o campo → selecionar todo o conteúdo → aguardar sincronização de `selectionchange` → inserir via `execCommand('insertText')` (ou `ClipboardEvent('paste')` com `DataTransfer` para múltiplos parágrafos/fallback) e verificar o estado reconciliado após `requestAnimationFrame` (mesmo quando `beforeinput.preventDefault()` faz `execCommand` retornar `false`).
   - **HTML `contenteditable` simples (não gerenciado):** se houver formatação inline real (`<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<s>`, `<a>`, `<mark>`) ou múltiplos blocos `<p>`, aplicar hunks localizados (`computeTextDiffHunks`) sobre nós `Text` elegíveis (ignorando e protegendo `<code>`, `<pre>` e `contenteditable="false"` contra ranges que os atravessem), preservando negrito, itálico e links ao redor; caso contrário, substituir atomicamente com `Range.selectNodeContents(el)` + `execCommand('insertText')`.
4. **Verificação pós-aplicação:**
   - Conferir se o texto no DOM refletiu a atualização. Se o editor bloquear a mutação programática, reportar `APPLY_FAILED` de forma segura sem corromper o conteúdo.

### 3. Desfazer da Extensão e Controle de Concorrência

- **Snapshot antes da requisição:** armazena texto completo, trecho selecionado, offsets/assinatura do conteúdo e timestamp. Antes de aplicar a resposta, compara novamente com o estado atual do campo; qualquer divergência cancela a substituição e retorna `CONCURRENT_EDIT_CONFLICT`.
- **Botão "Desfazer" temporário:** além do `Ctrl+Z` nativo, mantém o último snapshot por elemento em `WeakMap<HTMLElement, UndoEntry>` (exclusivamente em RAM da aba; nunca em `chrome.storage`), restaurando o texto original via o mesmo mecanismo seguro de inserção quando o usuário clica em "Desfazer".

### 4. Posicionamento Externo do Ícone e Sublinhado em Tempo Real (Shadow DOM)

- **Exceção documentada à diretriz de canto interno (`text-field-integration` §2):** testes reais no WhatsApp Web comprovaram que posicionar o ícone no canto direito _interno_ de campos expansíveis (sem mutar `padding-right` do site) sobrepõe palavras na primeira linha do texto. Por isso, `computeTriggerCoords` fixa o ícone **estritamente fora da caixa de texto** (logo acima da borda superior direita, `rect.top - 30px`, invertendo para logo abaixo `rect.bottom + 6px` apenas quando o campo está colado no topo da tela), atualizando em tempo real via `ResizeObserver`, `input`, `scroll` e `resize` — sem alterar qualquer estilo do site.
- **Sublinhado reto em tempo real e marca-texto temporário de correções sem mutar o DOM do site:** `UnderlineOverlay` desenha no Shadow DOM `closed` (`pointer-events: none`, zero `innerHTML`) tanto **sublinhados retos** (`<rect>` sólido ou `<line>` tracejada de alto contraste em acromatopsia, sem ondulação) quanto **marcações temporárias estilo marca-texto** (~4,5s com fade-out suave) exatamente sobre os trechos corrigidos após a aplicação (`computeCorrectedSpansFromDiff`), usando `Range.getClientRects()` em `contenteditable` e um elemento espelho efêmero no Shadow DOM para `<input>`/`<textarea>`. Cada um dos 5 perfis de daltonismo (`default`, `protanopia`, `deuteranopia`, `tritanopia`, `achromatopsia`) utiliza um par de tonalidades cientificamente distinguíveis entre si (erro vs. correção) e atualiza instantaneamente via `chrome.storage.onChanged`.

### 5. Editores explicitamente não suportados (bloqueados antes de exibir o ícone)

- **Editores baseados em canvas:** Google Docs (`.kix-appview-editor`, `.docs-texteventtarget-iframe`), elementos `<canvas>` e containers conhecidos de renderização canvas.
- **Editores de código:** `.cm-editor` (CodeMirror), `.monaco-editor` (Monaco), `.ace_editor` (Ace) e qualquer elemento com `spellcheck="false"`.

### 6. Matriz de Validação de Compatibilidade

| Alvo / Site                                  | Tipo de Editor                         | Estratégia Aplicada                                                                       | Status de Validação                                                                     |
| -------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Formulários HTML simples (`playground.html`) | `input`, `textarea`, `contenteditable` | `execCommand('insertText')` + fallback setter nativo + hunks localizados (`<b>`/`<code>`) | Validado (E2E Playwright em Chromium real — `Ctrl+Z` nativo e botão Desfazer)           |
| SPA controlado (React/Vue em fixture local)  | `input` / `textarea` controlado        | `execCommand('insertText')` + fallback prototype setter + `input`/`change`                | Validado (E2E Playwright em Chromium real — espelho de estado controlado atualizado)    |
| WhatsApp Web                                 | `contenteditable` (Lexical)            | Substituição atômica assíncrona (`selectAll` + `selectionchange` + `insertText`/`paste`)  | Validado (teste manual real no Chrome + E2E Playwright com 1 mutação atômica Lexical)   |
| Google Docs                                  | Canvas (`.kix-appview-editor`)         | Bloqueado explicitamente (fail-closed, não exibir ícone)                                  | Validado (unitário + E2E Playwright — ícone oculto e zero chamadas de rede)             |
| Gmail (composição de e-mail)                 | `contenteditable` rico                 | Hunks localizados / `Range` + `execCommand('insertText')`                                 | Pendente de validação manual em conta real (coberto via fixture `contenteditable` rico) |
| LinkedIn (postagens/mensagens)               | `contenteditable` (Quill/ProseMirror)  | Substituição atômica assíncrona em editor gerenciado                                      | Pendente de validação manual em conta real (coberto via seletor de editor gerenciado)   |
| X (compositor de post)                       | `contenteditable` (Draft.js)           | Substituição atômica assíncrona + verificação pós-aplicação                               | Pendente de validação manual em conta real (coberto via seletor de editor gerenciado)   |
| Notion                                       | `contenteditable` por blocos           | Substituição atômica / `Range` + `execCommand('insertText')`                              | Pendente de validação manual em conta real                                              |

## Alternativas consideradas

- **Opção A — Apenas setter nativo do protótipo em `input`/`textarea`:** garante atualização do estado React, mas limpa/contorna a pilha nativa de `Ctrl+Z` no Chromium.
- **Opção B — Mutação direta de `textContent` em `contenteditable`:** simples, porém destrói formatação inline (`<b>`, `<a>`), quebra editores baseados em modelo interno (Lexical/ProseMirror/Draft.js) e elimina `Ctrl+Z` nativo.

## Consequências (Segurança, Manutenção e UX)

- **Positivas:** `Ctrl+Z` nativo preservado na maioria dos editores, compatibilidade com React/Vue via fallback nativo, zero uso de `innerHTML` e proteção contra sobrescrita de edições concorrentes.
- **Negativas / Riscos aceitos:** `document.execCommand('insertText')` é marcado como legado na especificação web, embora continue sendo o mecanismo mais confiável no Chromium para manter a pilha de undo e interoperar com editores ricos; editores customizados (ex.: Draft.js no X) podem ainda rejeitar mutações em cenários específicos.
- **Mitigações:** Verificação pós-aplicação obrigatória, fallback documentado, botão "Desfazer" temporário em `WeakMap` e cobertura E2E em Playwright antes de release.
