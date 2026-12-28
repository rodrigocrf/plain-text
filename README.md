# Plain Text — Revisor PT-BR (Chrome & Edge MV3)

Extensão **open source** (Chromium Manifest V3 — pacote único para **Google Chrome** e **Microsoft Edge**) para revisão de **ortografia, pontuação, vírgulas, concordância e semântica em português do Brasil (`pt-BR`)** diretamente em campos de texto da web, construída em **Vanilla TypeScript (`strict`) + Shadow DOM** com foco em cibersegurança e privacidade (_privacy by design_ / LGPD).

---

## Principais Funcionalidades

- **Ícone flutuante não obstrutivo (Shadow DOM isolado):** ao focar um campo editável (`input[type=text|search]`, `textarea` ou `contenteditable`), o ícone aparece ancorado **fora da caixa de texto** (acima da borda superior direita, invertendo para baixo se o campo estiver no topo da tela), acompanhando caixas expansíveis como o WhatsApp Web sem cobrir nenhuma letra e sem alterar estilos do site.
- **Sublinhado reto em tempo real em 2 camadas (offline instantâneo + pré-análise completa por IA):** enquanto você digita, um motor local no Service Worker (dicionário oficial **VERO `pt-BR`** comprimido em gzip + regras locais) marca erros ortográficos e gramaticais básicos imediatamente; após uma pausa breve (~1,1 s, com consentimento LGPD ativo e opção habilitada nas Configurações), a pré-análise por IA sincroniza **100% dos ajustes** que serão aplicados (inclusive vírgulas, ponto e vírgula, concordância e semântica) antes do clique, mantendo cache em RAM para aplicação instantânea no duplo clique e fallback silencioso para offline caso a cota da API seja atingida.
- **Revisão completa por IA no duplo clique (aplicação instantânea do cache):** ao dar **dois cliques no ícone**, o texto do campo (ou apenas o trecho selecionado) é revisado pela **Gemini API (Free Tier — BYOK)** — reutilizando o resultado já em cache da pré-análise sem nova chamada de rede quando o texto não mudou — preservando quebras de linha, espaços e formatação inline (`<b>`, `<i>`, `<a>`, ignorando `<code>`).
- **Marca-texto temporário nas correções:** logo após aplicar a revisão, os trechos modificados recebem uma marcação suave temporária (~4,5s com fade-out) em tonalidade distinta do sublinhado.
- **Acessibilidade para daltonismo (5 perfis):** nas Configurações, escolha entre **Padrão**, **Protanopia**, **Deuteranopia (Okabe-Ito)**, **Tritanopia** e **Acromatopsia / Alto contraste (tracejado + contorno sólido)**, com pré-visualização ao vivo e atualização instantânea em todas as abas abertas.
- **Desfazer confiável e proteção de concorrência:** preserva `Ctrl+Z` nativo do navegador, oferece botão temporário **"Desfazer"** (em memória volátil `WeakMap`, jamais em `chrome.storage`) e recusa sobrescrever o campo se você continuar digitando durante a requisição.
- **Editor de Texto Autônomo (qualquer tamanho + persistência local + exportação):** clique no ícone do **Plain Text** na barra do navegador (ou em **Expandir no Editor** no card de 1 clique de qualquer campo de texto em sites) para abrir um editor completo em nova guia — com a **mesma experiência visual de correção dos sites** (sublinhado reto SVG em tempo real, card no hover com botão _Aplicar_, marca-texto temporário pós-correção, atalho configurável como `Tab`/mouse e aplicação instantânea do cache), **9 fontes reais** (`Arial`, `Calibri`, `Verdana`, `Georgia`, `Times New Roman`, `Garamond`, `Courier New`, `Consolas`, `Sistema`), **tamanhos de 10 pt a 36 pt** (`A-`/`A+`, na seleção ou no documento todo), títulos (`H1`–`H3`), negrito, itálico, sublinhado, tachado, alinhamento, listas, citações, colagem sanitizada contra XSS, biblioteca **"Meus textos"** salva 100% localmente em `IndexedDB` (com opção de desativar auto-save e apagar tudo), importação de `.txt`/`.md`, revisão em blocos para **textos de qualquer tamanho** com progresso e cancelamento, e exportação local em **PDF (`.pdf`)**, **Word (`.docx`)**, **Texto simples (`.txt`)**, **Markdown (`.md`)** e **HTML (`.html`)**, sem novas permissões no manifesto.
- **Textos longos:** em campos de sites, divide textos (até 10.000 caracteres) em blocos por parágrafo preservando separadores e oferece botão direto **Abrir no Editor** caso exceda esse limite; no **Editor Autônomo**, textos de qualquer tamanho são divididos automaticamente em lotes seguros para revisão integral.

---

## Instalação Local (Chrome e Edge)

### Pré-requisitos

- **Node.js `>= 22.0.0`** e `npm`
- **Google Chrome** ou **Microsoft Edge** (versão com suporte a Manifest V3)

### 1. Clonar, instalar dependências e compilar

```bash
git clone https://github.com/rodrigocrf/plain-text.git
cd plain-text
npm install
npm run build
```

O build de produção será gerado em **`dist/chrome-mv3/`** (pacote compatível tanto com Chrome quanto com Edge).

> **Empacotamento `.zip` (Chrome e Edge):**
>
> ```bash
> npm run package:zip
> ```
>
> Gera e audita automaticamente `dist/plain-text-v0.1.0-chromium-mv3.zip` (com caminhos POSIX `/`, zero sourcemaps `.map`, zero `.env` e zero origens `localhost`), pronto para distribuição manual ou futura submissão nas lojas.

### 2. Carregar como extensão não empacotada

- **No Google Chrome:**
  1. Acesse `chrome://extensions/`.
  2. Ative o **Modo do desenvolvedor** (canto superior direito).
  3. Clique em **Carregar sem compactação** (_Load unpacked_) e selecione a pasta `dist/chrome-mv3`.
- **No Microsoft Edge:**
  1. Acesse `edge://extensions/`.
  2. Ative o **Modo de desenvolvedor** (menu lateral esquerdo).
  3. Clique em **Carregar sem pacote** (_Load unpacked_) e selecione a pasta `dist/chrome-mv3`.

---

## Configuração Inicial (Chave Gratuita do Gemini + LGPD)

1. Clique no ícone do **Plain Text** na barra do navegador (ou em _Configurações_ no popover) para abrir a página de opções.
2. Gere uma chave gratuita da Gemini API:
   - Acesse [Google AI Studio — API Keys](https://aistudio.google.com/apikey) e faça login com sua conta Google.
   - Clique em **Create API key** e copie a chave gerada.
3. Na seção **2. Chave de API — Gemini (BYOK)** das opções do Plain Text:
   - Cole sua chave (ela é salva **apenas** em `chrome.storage.local` neste navegador, nunca sincronizada na nuvem e lida apenas pelo Service Worker).
   - Clique em **Salvar chave** e em **Testar conexão** (o provedor descobre automaticamente um modelo Flash ativo compatível com sua conta).
4. Na seção **3. Privacidade e Consentimento Explícito (LGPD)**:
   - Leia atentamente o aviso sobre os termos de _Unpaid Services_ da camada gratuita do Google e clique em **Aceitar consentimento (Gemini)**.
5. _(Opcional)_ Na seção **4**, ajuste o sublinhado em tempo real offline e escolha o modo de cores para daltonismo; na seção **5**, adicione domínios onde a extensão nunca deve atuar.

---

## Arquitetura, Segurança e Privacidade (LGPD)

```text
src/
├── core/          # Domínio puro (sem chrome/DOM): erros, filtros sensíveis, prompt, validador, diff, chunker, Hunspell PT-BR
├── providers/     # Interface AIProvider: GeminiProvider (BYOK + thinkingConfig mínimo), ChromeBuiltInProvider (stub inativo)
├── background/    # Service Worker MV3: único ponto de rede, validação de sender/schema, rate limiter, cache volátil em RAM, dicionário offline
├── content/       # Content Script (ISOLATED world): detecção fail-closed, UI em Shadow DOM closed, overlays, aplicação segura + UndoManager
├── options/       # Página de opções: chave BYOK, consentimento LGPD, daltonismo e blocklist de domínios
├── popup/         # Popup da barra do navegador: status rápido, acesso ao Editor Autônomo e Configurações
├── editor/        # Editor de texto autônomo em nova guia (formatação rica, revisão sem limite de tamanho e exportação)
├── shared/        # Constantes, schemas de storage/mensagens e logger sanitizado
└── entrypoints/   # Entrypoints finos WXT
```

### Controles de segurança implementados

- **Permissões mínimas:** apenas `"storage"` em `permissions` e `"https://generativelanguage.googleapis.com/*"` em `host_permissions`; `web_accessible_resources` vazio; `update_url` omitido; CSP `"script-src 'self'; object-src 'none';"`.
- **Bloqueio fail-closed em 2 camadas:**
  - **No DOM (antes de ler `.value`):** ignora `password`, `email`, `tel`, `hidden`, `number`, `autocomplete` de senha/cartão/OTP/username, atributos PT-BR/EN sensíveis (`cpf`, `cnpj`, `pix`, `cvv`, `token`, `secret`, `pagamento`), `spellcheck="false"`, editores canvas e editores de código.
  - **No Service Worker (antes da rede):** bloqueia envio de blocos PEM privados, prefixos de chaves de API e números de cartão válidos pelo algoritmo de Luhn.
- **Defesa contra prompt injection e XSS:** delimitador randômico por requisição (`USER_TEXT_<uuid>`), saída JSON estruturada obrigatória com validação de schema/tamanho/HTML/Markdown, zero `innerHTML`/`outerHTML`/`eval`/`new Function`, UI confinada a Shadow DOM `closed` em produção.
- **Privacidade e logs limpos:** zero telemetria, consentimento LGPD explícito antes de qualquer envio externo (incluindo pré-análise opcional por IA após pausa, desativável nas Configurações para modo 100% offline ao digitar) e logs estruturados (`logSafe`) sem nunca registrar texto do usuário ou chaves.

### Documentação técnica e auditorias

- [Plano de Arquitetura](docs/architecture-plan.md)
- [ADR-0001: Bundler e Build MV3 (WXT)](docs/adr/0001-bundler-e-build-mv3.md)
- [ADR-0002: Estratégia de Provedores de IA e Privacidade](docs/adr/0002-estrategia-de-provedores-ia-e-privacidade.md)
- [ADR-0003: Estratégia de Substituição de Texto, Undo e UI](docs/adr/0003-estrategia-de-substituicao-de-texto-e-undo.md)
- [ADR-0004: Permissões, Segurança e Campos Sensíveis](docs/adr/0004-permissoes-seguranca-e-campos-sensiveis.md)
- [ADR-0005: Editor de Texto Autônomo, Exportação Local e Pontos de Entrada UI/UX](docs/adr/0005-editor-autonomo-e-exportacao-local.md)
- [Relatório de Revisão de Segurança (`security-code-review`)](docs/security-review-report.md)

---

## Comandos de Desenvolvimento e Qualidade

```bash
npm run typecheck      # WXT prepare + TypeScript strict (tsc --noEmit)
npm run lint           # ESLint com --max-warnings=0 e fronteiras de camada
npm run format:check   # Verificação Prettier
npm run test:unit      # Testes unitários (Vitest)
npm run test:e2e       # Build E2E + testes Playwright em Chromium MV3 real
npm run ci:local       # Pipeline completo: typecheck, lint, format, secrets, unit, build, manifest, dist e npm audit
npm run package:zip    # Build + auditorias + pacote .zip verificado para Chrome e Edge
```

---

## Limitações Conhecidas

1. **Editores baseados em canvas e editores de código não são suportados:** Google Docs (`.kix-appview-editor`), `<canvas>`, Monaco, CodeMirror, Ace e campos com `spellcheck="false"` são bloqueados intencionalmente.
2. **Campos sensíveis e `input[type="email"]` bloqueados por padrão:** por segurança e aderência à LGPD (`ADR-0004`), senhas, cartões, OTP, CPF/CNPJ, chaves PIX e `input[type="email"]` nunca exibem o ícone nem têm conteúdo lido.
3. **Somente páginas HTTPS em produção:** `content_scripts` roda apenas em `https://*/*` (páginas `http://`, `chrome://`, `edge://` e `file://` são ignoradas).
4. **Camada gratuita da Gemini API (_Unpaid Services_):** conforme os termos do Google AI Studio, dados enviados na camada gratuita podem ser usados para melhoria de produtos e revisados por humanos, além de estarem sujeitos a cotas por minuto/dia (HTTP `429`). Não envie informações sigilosas na camada gratuita.
5. **Escopo do sublinhado em tempo real vs. duplo clique:** sem consentimento/chave ou com a pré-análise por IA desativada nas Configurações, o sublinhado em tempo real funciona **100% offline** (ortografia VERO `pt-BR` + regras locais); com a pré-análise por IA ativada e consentimento vigente, todos os ajustes que o Gemini aplicará (incluindo pontuação complexa, vírgulas, ponto e vírgula e semântica) passam a ser exibidos após pausa na digitação e reaproveitados instantaneamente do cache no duplo clique.
6. **Validação em editores ricos de terceiros:** formulários HTML, campos controlados estilo React, `contenteditable` rico (`<b>`/`<code>`), Lexical (validado também manualmente no WhatsApp Web no Chrome) e bloqueio do Google Docs estão validados; Gmail, LinkedIn, X e Notion seguem pendentes de validação manual em contas reais (ver matriz em [ADR-0003](docs/adr/0003-estrategia-de-substituicao-de-texto-e-undo.md)).
7. **Fora do escopo deste MVP:** publicação nas lojas (Chrome Web Store / Edge Add-ons), outros idiomas além de `pt-BR`, ativação da IA embutida do Chrome (`ChromeBuiltInProvider` permanece como stub inativo) e sincronização entre dispositivos.
