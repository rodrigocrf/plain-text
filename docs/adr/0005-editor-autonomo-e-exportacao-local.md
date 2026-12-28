# ADR-0005: Editor de Texto Autônomo, Exportação Local (Zero Dependências) e Pontos de Entrada UI/UX

- **Data:** 2026-12-28
- **Status:** Aceito

## Contexto

Usuários precisam redigir, formatar, revisar e salvar textos de **qualquer tamanho** localmente sem depender de um site específico (como e-mail, redes sociais ou editores web). Essa evolução exige resolver três decisões críticas preservando todas as garantias de segurança, privacidade (LGPD) e menor privilégio dos ADRs 0001–0004:

1. **Onde expor a entrada para o Editor (UI/UX):** apenas no ícone da barra do navegador ou também no ícone flutuante dos campos de texto em sites?
2. **Como revisar textos de qualquer tamanho** sem relaxar o teto defensivo de payload IPC (`MAX_TEXT_LENGTH_CHARS = 10_000`) nem introduzir risco de DoS no Service Worker?
3. **Como gerar arquivos PDF, DOCX, TXT, MD e HTML localmente** sem adicionar bibliotecas externas pesadas, vulneráveis ou com sinks proibidos (`innerHTML`/`eval`/`new Function`) e sem adicionar novas permissões ao `manifest.json`?

## Decisão

### 1. Avaliação de UI/UX — Pontos de Entrada (Progressive Disclosure)

- **Ícone superior da extensão na barra do navegador (`popup.html`):** torna-se um popup compacto e acessível com duas ações claras — **Abrir Editor de Texto** (CTA principal em nova guia `editor.html`) e **Configurações e Privacidade** — além do indicador de status (chave Gemini + consentimento LGPD e atalho ativo). A página de Configurações também exibe um atalho direto no cabeçalho.
- **Ícone flutuante nos campos de texto dos sites (`TriggerButton`):**
  - **Rejeitado:** adicionar um segundo ícone flutuante permanente ao lado do botão `24×24px` (aumentaria ruído visual, violaria a Lei de Fitts em alvos pequenos adjacentes e elevaria risco de sobreposição sobre botões dos sites).
  - **Adotado (Progressive Disclosure):** incluir um botão secundário discreto **"Expandir no Editor"** / **"Abrir Editor de Texto"** **dentro do card de resumo de 1 clique (`IssuePreviewCard`)** e no **popover de erro `TEXT_TOO_LONG` (`StatusPopover`)**. Enquanto o usuário digita, a interface permanece com apenas um ícone limpo; quando deseja tela cheia ou excede 10.000 caracteres em um campo web, basta 1 clique para continuar no Editor com o texto transferido localmente via **handoff efêmero em RAM** (token UUID de uso único no Service Worker, TTL de 30 s, bloqueado para conteúdo sensível e jamais gravado em `chrome.storage` ou URL).

### 2. Paridade de Correção com Caixas Web, Textos de Qualquer Tamanho e Segurança

- O teto defensivo `MAX_TEXT_LENGTH_CHARS = 10_000` por mensagem IPC (`REVISE_TEXT`, `SPELLCHECK_TEXT`, `PREVIEW_REVISION`) permanece intacto no roteador.
- **Experiência idêntica às caixas de texto dos sites (`EditorVisualOverlay`):** o Editor adota a mesma camada visual das páginas web — sublinhados retos em SVG (sólidos ou tracejados em Acromatopsia nos 5 perfis de daltonismo), recorte estrito pela viewport visível (`MAX_VISIBLE_RECTS = 200` para manter 60 FPS mesmo em textos enormes), card flutuante no hover com explicação da regra + botão **"Aplicar"**, marca-texto temporário pós-correção (~4,5 s com fade-out), reaproveitamento instantâneo do cache da pré-análise por IA (0 chamadas HTTP extras) e disparo pelo mesmo atalho configurado nas Configurações (teclado como `Tab` ou botão do mouse).
- **Aplicação segura por blocos + verificação pós-revisão:** o Editor divide documentos extensos no cliente (`reviseUnlimitedText` e `spellcheckUnlimitedText` usando `splitTextIntoRevisionBatches`, com fallback seguro por palavras/caracteres em `chunker.ts`) em lotes seguros (`<= 5.600` caracteres), exibindo progresso (`"Revisando bloco X de Y..."`) e botão **"Cancelar"**. O diff é aplicado **alinhado bloco a bloco** (`applyTextDiffToEditorCanvas`), garantindo que linhas em branco (`<p><br></p>`) ou normalizações de quebra de linha pela IA nunca descartem trechos, preservando formatação rica (`<h1>`–`<h3>`, negrito, itálico, sublinhado, tachado, fontes/tamanhos inline, listas, citações e alinhamento). Após cada revisão, a ortografia offline é reexecutada automaticamente para nunca exibir _"Sem erros"_ caso reste alguma palavra incorreta.
- **Tipo de fonte e tamanho real:** suporte a **9 fontes reais** (`Sistema`, `Arial`, `Calibri / Segoe UI`, `Verdana`, `Georgia`, `Times New Roman`, `Garamond`, `Courier New`, `Consolas`) e **tamanhos numéricos de 10 pt a 36 pt** (com botões `A-`/`A+`), aplicáveis tanto ao trecho selecionado quanto ao documento inteiro e refletidos nas exportações (`.html`, `.docx` e `.pdf`).
- Colagem (`paste`) no Editor intercepta HTML externo via `DOMParser` inerte com allowlist estrita de tags semânticas (sem atributos, scripts, estilos, imagens ou `innerHTML`).

### 3. Persistência Local Opcional ("Meus textos" via IndexedDB)

- **Avaliação técnica e de desempenho (`IndexedDB` vs. `chrome.storage.local`):**
  - `chrome.storage.local` tem limite global de ~10 MB e propaga eventos `chrome.storage.onChanged` para todas as abas e o Service Worker a cada gravação — inadequado para múltiplos documentos longos.
  - **`IndexedDB`** no origin isolado `chrome-extension://<id>` exige **zero novas permissões no manifesto**, oferece cota ampla e assíncrona (`< 2 ms` por gravação com debounce de 800 ms), **não roda nem aloca memória nos sites ou no Service Worker** (impacto zero na navegação) e mantém todos os textos **100% locais neste navegador** (zero nuvem).
- **Segurança e LGPD:** armazena exclusivamente o AST estruturado `DocumentModel` em JSON (validado em runtime na leitura; jamais HTML bruto, eliminando risco de XSS persistente ao reabrir). O painel recolhível **"Meus textos"** (até 200 documentos recentes) traz toggle explícito **"Salvar automaticamente"**, exclusão individual e botão **"Limpar tudo"**; com auto-save desativado, o editor opera apenas em RAM com aviso `beforeunload`.

### 4. Exportação Local em 5 Formatos Populares (Zero Dependências e Zero Permissões Extras)

Todos os geradores vivem em `src/core/export/` (TypeScript puro, agnóstico de DOM/navegador, zero dependências npm) a partir do AST `DocumentModel`:

- **PDF (`.pdf`):** gerador PDF 1.4 nativo com `WinAnsiEncoding` (cobertura integral de acentuação `pt-BR` e tipografia), fontes Type 1 padrão (`Helvetica`, `Times-Roman`, `Courier` com variações Regular/Bold/Italic/BoldItalic), quebra de linha por largura, alinhamento, sublinhado/tachado, citações, listas, paginação A4 automática e numeração de páginas.
- **Word (`.docx`):** pacote OOXML compatível com Microsoft Word, LibreOffice Writer e Google Docs via escritor ZIP STORE puro com CRC-32 e escape XML estrito.
- **Texto simples (`.txt`)**, **Markdown (`.md`)** e **Página Web (`.html`)** com escape HTML integral.
- Downloads são iniciados com `Blob` + `<a download>` na própria guia da extensão — **zero novas permissões no `manifest.json`** (`permissions` permanece estritamente `["storage"]`, sem `tabs` e sem `downloads`; `web_accessible_resources` permanece vazio).

## Consequências

- **Positivas:** zero aumento na superfície de ataque ou nas permissões do manifesto; zero novas dependências de runtime; suporte a documentos de qualquer extensão; experiência coerente tanto fora quanto dentro de sites.
- **Limitações conhecidas:** PDF utiliza as 3 famílias tipográficas padrão Type 1 em `WinAnsiEncoding` (símbolos fora da tabela Windows-1252, como emojis, são omitidos no PDF, permanecendo preservados em `.docx`, `.txt`, `.md`, `.html` e na opção "Imprimir…").
