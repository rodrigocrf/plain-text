# ADR-0004: Permissões Mínimas, Hardening de Manifesto e Política de Campos Sensíveis

- **Data:** 2026-12-09
- **Status:** Aceito (`input[type="email"]` mantido bloqueado)

## Contexto

A extensão atua em campos editáveis de páginas web arbitrárias visitadas pelo usuário, o que amplia a superfície de ataque (páginas hostis, XSS, mensagens forjadas e coleta acidental de dados sensíveis). As skills `extension-security-hardening` e `security-code-review` impõem menor privilégio, CSP restritiva, isolamento total em Shadow DOM e detecção fail-closed de campos sensíveis.

## Decisão

### 1. Manifesto MV3 (Chrome e Edge — mesmo pacote)

| Campo                                     | Valor em Produção                                                                                                  | Justificativa                                                                                                                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest_version`                        | `3`                                                                                                                | Padrão obrigatório na Chrome Web Store e Microsoft Edge Add-ons.                                                                                                                                                                          |
| `permissions`                             | `["storage"]`                                                                                                      | Persistir preferências, consentimento LGPD e chave BYOK em `chrome.storage.local`, além do rate limiter volátil em `chrome.storage.session`. Zero permissões de alto risco (`tabs`, `cookies`, `history`, `webRequest`, `clipboardRead`). |
| `host_permissions`                        | `["https://generativelanguage.googleapis.com/*"]`                                                                  | Origem HTTPS estrita da API do Gemini suportada no MVP, chamada exclusivamente pelo Service Worker (contornando CORS sem abrir permissões amplas). Nenhuma permissão `<all_urls>`, `http://*/*` ou `localhost` no build de produção.      |
| `content_scripts.matches`                 | `["https://*/*"]` (produção); inclui `http://localhost/*` e `http://127.0.0.1/*` **apenas** no build isolado `e2e` | Permite detectar foco em campos editáveis em páginas HTTPS onde o usuário escreve; nunca atua em `chrome://`, `edge://`, `about:`, `file://` ou `chrome-extension://`. Executado no `world: "ISOLATED"` padrão.                           |
| `content_security_policy.extension_pages` | `"script-src 'self'; object-src 'none';"`                                                                          | Bloqueia scripts inline, `eval` e carregamento de código remoto.                                                                                                                                                                          |
| `web_accessible_resources`                | Omitido (vazio)                                                                                                    | Evita exposição de recursos internos e previne fingerprinting da extensão por páginas hostis.                                                                                                                                             |
| `update_url`                              | Omitido                                                                                                            | Requisito obrigatório de compatibilidade com Microsoft Edge Add-ons (mantendo pacote único Chrome + Edge).                                                                                                                                |

_(Nota de evolução pré-loja: para publicação futura nas lojas, os endpoints em `host_permissions` poderão ser movidos para `optional_host_permissions` solicitados via `chrome.permissions.request()` no momento do aceite de consentimento na página de Opções, reduzindo ainda mais avisos de instalação.)_

### 2. Isolamento de UI e Mensageria

- **Shadow DOM:** host único `<plain-text-host>` anexado ao `document.documentElement` com `attachShadow({ mode: 'closed' })` em produção (alternado para `'open'` exclusivamente por constante de build no modo `e2e` para inspeção pelo Playwright).
- **DOM seguro:** proibição absoluta de `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` e `new Function`; ícones SVG criados exclusivamente via `document.createElementNS`.
- **Mensageria:** o roteador central no Service Worker valida `sender.id === chrome.runtime.id`, `sender.tab?.id` + origem HTTPS (ou `chrome-extension://<id>/` para a página de Opções) e faz validação de schema em runtime (sem `any` ou `as Tipo`). O Content Script nunca lê ou recebe chaves de API.

### 3. Política Fail-Closed de Campos Sensíveis e Conflito Identificado (`input[type=email]`)

Seguindo `extension-security-hardening/references/sensitive-fields-heuristics.md`:

- **Tipos permitidos (proposta):** `textarea`, `contenteditable="true"` / `"plaintext-only"`, `input` sem `type` (padrão `text`), `input[type="text"]` e `input[type="search"]`.
- **Conflito resolvido com a solicitação inicial:** o pedido inicial citou `input[type=text|search|email]`, porém a skill `extension-security-hardening` (`sensitive-fields-heuristics.md` §1) **bloqueia explicitamente `input[type="email"]`** (endereços de e-mail são PII sob a LGPD, não são texto corrido em português e sofrem falsos positivos de correção; além disso, assuntos e corpos de e-mail em webmails usam `input[type="text"]` e `contenteditable`).
  - **Resolução aceita:** manter `input[type="email"]` **bloqueado por padrão** em conformidade com a hierarquia de segurança do projeto.
- **Sempre bloqueados:** `password`, `hidden`, `tel`, `number`, `url`, `file`, tokens `autocomplete` sensíveis (`current-password`, `new-password`, `one-time-code`, `cc-*`, `webauthn`, `username`), regex em `name`/`id`/`placeholder`/`aria-label`/`data-*` (senha, token, OTP, CVV, cartão, CPF, CNPJ, chave PIX, etc.), `disabled`/`readOnly`/`aria-readonly="true"`, campos ocultos, `data-no-proofread`/`data-1p-ignore`/`data-lpignore="true"`, `spellcheck="false"` em `<input>` de linha única (mantido liberado em `<textarea>` e `contenteditable` multilinha não-código para suportar tradutores como Google Tradutor/DeepL e editores como ProseMirror/TipTap que desligam o corretor nativo), editores de código/terminais (`.cm-editor`, `.cm-content`, `.CodeMirror`, `.monaco-editor`, `.ace_editor`, `.xterm`, `.prism-editor`, `.jp-CodeCell`, `[data-code-editor="true"]`, `[data-mode-id]`, `code`, `pre`) e editores canvas.
- **Iframes `about:blank` de editores ricos (TinyMCE / CKEditor 4):** suportados exclusivamente quando subframes _same-origin_ herdam uma origem HTTPS válida (`sender.origin` preenchido pelo navegador); abas top-level `about:blank` ou iframes _sandboxed_ com `origin: "null"` continuam bloqueados em modo fail-closed.
- **Isolamento de eventos em modais (`document_start`):** um _UI Event Shield_ no `ISOLATED` world intercepta eventos de ponteiro/clique direcionados ao `<plain-text-host>` na fase de captura de `window` (antes de qualquer listener _click-outside_ de modais como Google Keep, Radix, MUI ou Notion) e redespacha internamente no Shadow DOM com `composed: false`; para `<dialog open>` nativo (HTML5 Top Layer), o host monta temporariamente dentro do `<dialog>` ativo para não ficar `inert`.
- **Filtro local de conteúdo sensível colado:** antes de enviar texto ao provedor externo, bloquear localmente se detectar padrões claros de chaves de API (`AIza...`, `gsk_...`, `sk-...`), blocos PEM privados ou números de cartão válidos pelo algoritmo de Luhn.

### 4. Verificação em Tempo Real 100% Local/Offline (Preservação Integral da LGPD)

- **Aderência estrita a `lgpd-consent-checklist.md` §2:** nenhuma requisição externa é enviada enquanto o usuário digita ou pausa a digitação. A verificação em tempo real roda integralmente offline no Service Worker combinando:
  1. Motor Hunspell em TypeScript puro (`src/core/spellcheck/hunspell-checker.ts`) alimentado pelo dicionário oficial VERO `pt-BR` comprimido em gzip no build (`dictionaries/pt-BR.{aff,dic}.gz`, ~1,37 MB, descomprimido localmente via `DecompressionStream('gzip')`, sem `web_accessible_resources`).
  2. Motor de regras gramaticais e tipográficas PT-BR (`src/core/spellcheck/local-grammar-rules.ts`): concordância frequente (`nos vai`, `a gente vamos`, `eles vai`, `para mim fazer`, `houveram`, `menas`), acentos omitidos de alta frequência ignorados por homógrafos verbais (`amanha`, `virgula`, `sabado`, `o numero`, `sem duvida`, `a ultima`, `no inicio`), vírgulas estruturais (após locuções/saudações iniciais e antes de adversativas/conclusivas), espaços duplos, espaçamento de pontuação, palavras repetidas e inicial minúscula.
- **Revisão semântica/gramatical completa por IA (Gemini):** ocorre exclusivamente sob demanda no duplo clique explícito (com `thinkingConfig` mínimo/0, prompt compacto, chunking paralelo e cache volátil em RAM + coalescência _single-flight_), mediante consentimento explícito e bloqueio fail-closed de campos/conteúdos sensíveis.

## Alternativas consideradas

- **Opção A — Usar `optional_host_permissions` desde o MVP:** reduz permissões iniciais, mas `chrome.permissions.request()` abre diálogo nativo do navegador que complica a automação E2E em Playwright sem ganho adicional de segurança em relação a dois domínios HTTPS estritos de API já protegidos por consentimento explícito no fluxo.
- **Opção B — Permitir `input[type="email"]`:** atende literalmente à lista inicial de tipos, mas viola `extension-security-hardening` e expõe PII (endereços de e-mail) sem benefício real de revisão linguística.

## Consequências (Segurança, Manutenção e UX)

- **Positivas:** `audit-manifest.mjs` aprova o manifesto de produção com 0 erros; superfície de ataque mínima; aderência simultânea às políticas da Chrome Web Store, Edge Add-ons e LGPD.
- **Negativas / Riscos aceitos:** Usuários em páginas HTTP não criptografadas não verão o ícone de revisão em produção (decisão intencional de segurança).
- **Mitigações:** Mensagens claras na documentação (`README.md`) sobre páginas e campos não suportados, além de cobertura de testes unitários e E2E para cada regra de bloqueio.
