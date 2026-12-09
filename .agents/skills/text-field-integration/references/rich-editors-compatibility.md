# Compatibilidade com Inputs, Textareas e Editores Ricos

## 1. `<input>` e `<textarea>` (incluindo React/Vue/Angular)

1. **Preservar `Ctrl+Z` nativo (preferencial):**
   - Com o campo focado, selecione o intervalo alvo (`el.setSelectionRange(0, el.value.length)`) e tente `document.execCommand('insertText', false, correctedText)`. Em Chromium, isso registra a operação na pilha nativa de undo do navegador e dispara o evento `input` reconhecido por React/Vue.
2. **Fallback controlado (caso `execCommand` retorne `false`):**
   - Use o setter nativo do protótipo (`Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, correctedText)`) seguido de `el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: correctedText }))` e `el.dispatchEvent(new Event('change', { bubbles: true }))`.
3. **Preservação de cursor:** calcule a posição proporcional ou mapeie o deslocamento relativo (`Math.min(previousSelectionEnd, correctedText.length)`) e restaure com `setSelectionRange`.

## 2. `contenteditable` simples e editores ricos (ProseMirror, Lexical, Quill, Slate, Gmail, Notion)

- **Nunca substitua o HTML inteiro** (`innerHTML`) — isso destrói marcações de negrito, links, menções e estado interno do editor.
- **Estratégia por nós de texto / seleção:**
  1. Se o editor tiver texto puro ou seleção ativa, aplique via `Selection` + `Range` + `document.execCommand('insertText', false, correctedText)` (em Chromium, editores como Lexical, ProseMirror e Gmail interceptam o `beforeinput` gerado por `insertText` e atualizam seu estado interno e histórico de undo de forma limpa).
  2. Para blocos com formatação mista (`<b>`, `<a>`, `<p>`), percorra os `Text` nodes visíveis (via `TreeWalker` com `NodeFilter.SHOW_TEXT`), evitando modificar nós dentro de `<code>`, `<pre>` ou elementos com `contenteditable="false"`. Aplique correções por bloco/parágrafo para preservar negrito, itálico e links ao redor.
  3. **Verificação pós-aplicação:** confirme que o texto efetivamente mudou no DOM. Caso o editor bloqueie mutação programática (ex.: alguns editores canvas como Google Docs), exiba feedback claro ao usuário com opção segura de copiar a versão revisada para a área de transferência mediante clique explícito.

## 3. Editores de código (sempre ignorar)

Nunca exibir ícone de revisão ortográfica dentro de `.cm-editor` (CodeMirror), `.monaco-editor` (Monaco), `.ace_editor` (Ace) ou qualquer elemento com `spellcheck="false"`.
