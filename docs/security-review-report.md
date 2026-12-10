# Relatório de Revisão de Segurança — Fase 6 (`security-code-review`)

- **Projeto:** Plain Text — Revisor PT-BR (MV3 para Chrome e Edge)
- **Data da auditoria:** 2026-12-10
- **Versão auditada:** `0.1.0`
- **Veredito:** **[APROVADO PARA COMMIT / MVP / PACOTE ZIP]** — 0 achados Críticos, 0 achados Altos, 0 vulnerabilidades em dependências.

---

## 1. Evidências dos Auditores Automatizados

| Verificação                    | Comando executado                                                             | Resultado                                     | Observações                                                                                                                                                                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tipagem estrita (`strict`)     | `npm run typecheck` (`wxt prepare && tsc --noEmit`)                           | **PASSOU** (0 erros)                          | Zero `any`, zero `@ts-ignore`/`@ts-nocheck`                                                                                                                                                                                                                                                                           |
| Lint e fronteiras de camada    | `npm run lint` (`eslint . --max-warnings=0`)                                  | **PASSOU** (0 erros, 0 warnings)              | Bloqueio estático de sinks DOM, `chrome.storage.sync` e imports inválidos entre camadas                                                                                                                                                                                                                               |
| Formatação                     | `npm run format:check` (`prettier --check .`)                                 | **PASSOU**                                    | 100% conforme                                                                                                                                                                                                                                                                                                         |
| Segredos e sinks (repositório) | `npm run audit:secrets` (`check-secrets-and-sinks.mjs .`)                     | **PASSOU** (0 violações)                      | Repositório inteiro varrido                                                                                                                                                                                                                                                                                           |
| Segredos e sinks (bundle prod) | `npm run audit:dist` (`check-secrets-and-sinks.mjs dist/chrome-mv3`)          | **PASSOU** (0 violações)                      | Bundle minificado de produção limpo                                                                                                                                                                                                                                                                                   |
| Manifesto de produção          | `npm run audit:manifest` (`audit-manifest.mjs dist/chrome-mv3/manifest.json`) | **PASSOU** (0 erros, 1 aviso esperado)        | Aviso esperado sobre `https://*/*` em `content_scripts`, mitigado por bloqueio fail-closed + Shadow DOM `closed` + suíte unitária e E2E                                                                                                                                                                               |
| Supply chain (`npm audit`)     | `npm run audit:deps` (`npm audit --audit-level=moderate`)                     | **PASSOU** (`found 0 vulnerabilities`)        | Versões travadas via `package-lock.json`                                                                                                                                                                                                                                                                              |
| Testes unitários               | `npm run test:unit` (`vitest run`)                                            | **PASSOU** (11 arquivos, 94/94 testes)        | Cobertura de campos sensíveis, conteúdo sensível, prompt/saída, Hunspell PT-BR + regras locais offline, providers (`thinkingConfig` + fallback 400), roteador (cache RAM + single-flight), chunker paralelo, diff/marca-texto, text-applier, undo e opções                                                            |
| Testes E2E (extensão real)     | `npm run test:e2e` (`wxt build --mode e2e && playwright test`)                | **PASSOU** (5/5 suítes em Chromium MV3 real)  | Perfil limpo (LGPD), opções, `input`, React controlado, `textarea` + `Ctrl+Z` + Desfazer, `contenteditable` rico (`<b>`/`<code>`), Lexical atômico, concorrência, HTTP 429, prompt injection, campos sensíveis/canvas/código, ícone externo, sublinhado reto offline, marca-texto temporário e 5 perfis de daltonismo |
| Empacotamento `.zip`           | `npm run package:zip` (`scripts/package-zip.mjs`)                             | **PASSOU** (Chrome e Edge MV3 — pacote único) | Verifica alinhamento de versão SemVer, caminhos POSIX `/`, presença do dicionário `.gz`, ausência de `.map`/`.env`/`localhost`/`update_url` e integridade do Central Directory ZIP                                                                                                                                    |

---

## 2. Inspeção Manual das 7 Superfícies Críticas

### 2.1 Permissões e CSP (`dist/chrome-mv3/manifest.json` e `wxt.config.ts`)

- **Status:** Aprovado.
- **Evidência:**
  - `permissions`: exclusivamente `["storage"]`.
  - `host_permissions`: exclusivamente `["https://generativelanguage.googleapis.com/*"]` (justificado no `docs/adr/0004-permissoes-seguranca-e-campos-sensiveis.md`). Nenhum vestígio de LanguageTool ou `localhost` no build de produção.
  - `content_security_policy.extension_pages`: `"script-src 'self'; object-src 'none';"`.
  - `content_scripts`: `matches: ["https://*/*"]`, `run_at: "document_idle"`, `world: "ISOLATED"`. Os padrões `http://127.0.0.1/*` e `http://localhost/*` são injetados apenas no build isolado `--mode e2e` (`dist/chrome-mv3-e2e/`).
  - Build de produção (`dist/chrome-mv3/`): 13 arquivos (139,59 kB de código/UI + `dictionaries/pt-BR.{aff,dic}.gz` offline para o Service Worker), `sourcemap: false`, zero arquivos `.map`, `.env` ou fixtures, zero `web_accessible_resources`.

### 2.2 Isolamento de UI e Prevenção de XSS

- **Status:** Aprovado.
- **Evidência:**
  - Todo o UI injetado na página (botão flutuante, tooltip e popover de status/desfazer) vive dentro de um Shadow DOM em modo `closed` em produção (`src/content/ui/shadow-host.ts`).
  - Zero ocorrências de `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` ou `new Function` no código-fonte e no bundle final.
  - Todos os nós de interface e SVGs são criados via `createElement`, `createElementNS` e `textContent`.
  - Nenhuma mutação de estilo inline é aplicada nos campos da página hospedeira.

### 2.3 Mensageria entre Contextos (`src/background/message-router.ts` e `src/shared/messages.ts`)

- **Status:** Aprovado.
- **Evidência:**
  - `routeRuntimeMessage` valida `sender.id === runtimeId`, `typeof sender.tab?.id === 'number'` e `isSupportedPageOrigin` (`https:` em produção) para content scripts, e exige prefixo `chrome-extension://<runtimeId>/` para mensagens da página de opções (`TEST_PROVIDER_CONNECTION`).
  - Todas as cargas úteis passam por validação estrita de schema em runtime (`parseContentRuntimeRequest`, `parseOptionsRuntimeRequest`) com allowlist de `type`, `language`, `providerId` e limite máximo de caracteres (`MAX_TEXT_LENGTH`).
  - O content script nunca lê a chave de API nem realiza chamadas `fetch` diretas à rede.

### 2.4 Bloqueio de Campos e Conteúdos Sensíveis (`src/core/security/`)

- **Status:** Aprovado.
- **Evidência:**
  - **Camada 1 (DOM, antes de ler `.value`):** `evaluateFieldEligibility` bloqueia em modo fail-closed `input[type=password|email|tel|hidden|number]`, tokens de `autocomplete` (`current-password`, `new-password`, `one-time-code`, `cc-*`, `webauthn`, `username`), regex PT-BR/EN de atributos (`cpf`, `cnpj`, `pix`, `cvv`, `token`, `secret`, `pagamento`, `senha`), `spellcheck="false"`, opt-out explícito, editores canvas (Google Docs `.kix-appview-editor`) e editores de código (Monaco, CodeMirror, Ace).
  - **Camada 2 (Service Worker, antes da rede):** `detectSensitiveContent` bloqueia envio de blocos PEM privados, padrões de chaves de API (`AIza...`, `gsk_...`, `sk-...`, `ghp_...`, `AKIA...`) e sequências numéricas válidas pelo algoritmo de Luhn (cartões de pagamento).
  - Validado por 36+ testes unitários e pelo teste E2E em Chromium real (0 requisições de rede ao focar campos sensíveis).

### 2.5 Integração com LLM, Chaves e Logs (`src/providers/`, `src/core/ai/`, `src/shared/logger.ts`)

- **Status:** Aprovado.
- **Evidência:**
  - Chave BYOK da Gemini API gravada exclusivamente em `chrome.storage.local` (jamais `chrome.storage.sync`), enviada apenas no cabeçalho HTTP `x-goog-api-key` (nunca na URL/query string) e lida apenas pelo Service Worker.
  - Instrução de sistema fixa + temperatura baixa (`0.1`) + delimitador aleatório por requisição (`USER_TEXT_<uuid>`) isolando texto do usuário como dado não confiável.
  - Saída estruturada exigida (`responseMimeType: "application/json"` + `responseSchema`) e filtragem de partes `thought: true`.
  - `validateModelOutput` rejeita vazamento de delimitador, expansão excessiva (> 1,5x) ou truncamento (< 0,4x), prefixos conversacionais de prompt injection, HTML/JS perigoso e cercas Markdown inesperadas.
  - Timeout via `AbortController` (12s), retry com backoff exponencial + jitter apenas em `429` e `5xx`, e rate limiting local em janela deslizante (`SlidingWindowRateLimiter`).
  - `logSafe` aplica allowlist fixa (`event`, `requestId`, `providerId`, `statusCode`, `latencyMs`, `errorCode`), garantindo ausência de texto do usuário e de chaves nos logs.

### 2.6 Privacidade e LGPD (`src/options/`, `src/background/revision-service.ts`)

- **Status:** Aprovado.
- **Evidência:**
  - Zero envio automático durante digitação; revisão ocorre apenas após duplo clique explícito.
  - Consentimento explícito obrigatório por provedor (`consentVersion: "2026-12-v1"`), com bloqueio total de rede em perfil limpo (validado em E2E).
  - Aviso destacado na página de opções informando que a camada gratuita da Gemini API (_Unpaid Services_) pode usar dados enviados para melhoria de produtos e revisão humana pelo Google.
  - Revogação em 1 clique e lista de domínios desativados sincronizada em tempo real via `chrome.storage.onChanged`.
  - Zero telemetria, analytics ou rastreamento de navegação.

### 2.7 Higiene de Repositório Público e Git

- **Status:** Aprovado (com verificação operacional pendente no painel do GitHub).
- **Evidência:**
  - `.gitignore` bloqueia `.env`, `.env.*`, `*.pem`, `*.key`, `.agents/mcp_config.json`, `dist/`, `*.zip`, `test-results/` e `playwright-report/`.
  - `git remote -v` aponta para `https://github.com/rodrigocrf/plain-text.git` sem tokens ou credenciais embutidos na URL.
  - Varredura nos arquivos versionados confirmou ausência de caminhos locais com nome de usuário, chaves reais ou PII.
  - **Ação operacional recomendada no GitHub:** confirmar em _Settings → Code security_ do repositório que **Secret Scanning** e **Push Protection** estejam habilitados.

---

## 3. Prontidão frente ao Checklist Pré-Publicação nas Lojas (`store-submission-security-checklist.md`)

> Nota: publicação nas lojas está fora do escopo deste MVP, mas os pré-requisitos técnicos foram auditados para facilitar a evolução para `v1.0`.

- [x] `host_permissions` de desenvolvimento (`localhost`) ausentes do build de produção (`dist/chrome-mv3`).
- [x] Sourcemaps (`.map`), `.env`, fixtures e scripts de desenvolvimento ausentes do build de produção.
- [x] Versão SemVer (`0.1.0`) alinhada entre `package.json` e `dist/chrome-mv3/manifest.json`.
- [x] Propósito único (revisão de texto pt-BR) e justificativas de `storage` + `https://generativelanguage.googleapis.com/*` documentados no `ADR-0004`.
- [x] Fluxo de consentimento explícito em perfil limpo validado em E2E no Chromium.
- [ ] _(Pré-publicação futura — fora do escopo do MVP)_ Publicar página HTTPS pública de Política de Privacidade para vincular no painel da Chrome Web Store e do Microsoft Edge Partner Center.
- [ ] _(Pré-publicação futura — fora do escopo do MVP)_ Validar manualmente o pacote final no Microsoft Edge em perfil limpo e em sites adicionais da matriz do `ADR-0003` (Gmail, LinkedIn, X, Notion).

---

## 4. Achados e Classificação de Severidade

| Severidade          | Quantidade | Detalhes                                                                                                                                                                                                     |
| ------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Crítico             | 0          | —                                                                                                                                                                                                            |
| Alto                | 0          | —                                                                                                                                                                                                            |
| Médio               | 0          | —                                                                                                                                                                                                            |
| Baixo / Informativo | 2          | (1) Aviso informativo do `audit-manifest.mjs` sobre `https://*/*` em `content_scripts`, mitigado por bloqueio fail-closed e testes; (2) Confirmar Secret Scanning + Push Protection no painel web do GitHub. |
