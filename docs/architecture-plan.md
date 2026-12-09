# Plano Arquitetural e de Execução — Plain Text (MVP MV3)

Este documento define a arquitetura, as fronteiras de segurança, a árvore de pastas e o plano de execução faseado da extensão **Plain Text** (Chromium Manifest V3 para Google Chrome e Microsoft Edge).

## 1. Princípios e Hierarquia de Decisão

Todas as decisões seguem estritamente a ordem de prioridade definida em `.agents/skills/README.md`:

1. **Cibersegurança e Privacidade (LGPD):** isolamento em Shadow DOM, ausência de `innerHTML`/`eval`, menor privilégio em `manifest.json`, validação de `sender` e schema em runtime, bloqueio fail-closed de campos sensíveis, consentimento explícito por provedor e zero telemetria.
2. **Clean Code (TypeScript `strict`):** `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, zero `any`/`@ts-ignore`, funções pequenas (<= 40 linhas), constantes nomeadas com unidade e `Result<T, E>` com catálogo fechado de erros.
3. **Engenharia e Auditabilidade:** zero dependências em runtime no Content Script, dependências mínimas de desenvolvimento com lockfile, testes unitários/E2E e scripts automatizados de auditoria.

---

## 2. Estrutura de Pastas e Fronteiras de Camadas

A estrutura segue `extension-mv3-architecture/references/folder-structure-and-boundaries.md`:

```text
plain-text/
├── docs/
│   ├── architecture-plan.md             # Este plano detalhado
│   ├── security-review-report.md        # Checklist consolidado (Fase 6)
│   └── adr/
│       ├── 0001-bundler-e-build-mv3.md
│       ├── 0002-estrategia-de-provedores-ia-e-privacidade.md
│       ├── 0003-estrategia-de-substituicao-de-texto-e-undo.md
│       └── 0004-permissoes-seguranca-e-campos-sensiveis.md
├── public/
│   └── icons/                           # Ícones PNG 16/32/48/128 da extensão
├── scripts/
│   └── package-zip.mjs                  # Empacotamento limpo (.zip) para Chrome/Edge (Fase 7)
├── src/
│   ├── entrypoints/                     # Wrappers mínimos exigidos pelo WXT (sem lógica de negócio)
│   │   ├── background.ts                # Delega para src/background/index.ts
│   │   ├── content.ts                   # Delega para src/content/index.ts
│   │   └── options/
│   │       ├── index.html               # Página de opções (carrega src/options/index.ts)
│   │       └── main.ts                  # Delega para src/options/index.ts
│   ├── core/                            # Domínio puro (ZERO chrome.* ou DOM da página)
│   │   ├── ai/
│   │   │   ├── ai-provider.ts           # Interface AIProvider, RevisionInput/Output
│   │   │   ├── prompt-builder.ts        # Prompt isolado com delimitador randômico por requisição
│   │   │   └── output-validator.ts      # Validação rígida contra prompt injection, XSS e tamanho
│   │   ├── errors/
│   │   │   └── app-error.ts             # Result<T, E>, ok/err e catálogo RevisionErrorCode
│   │   ├── security/
│   │   │   ├── sensitive-field.ts       # Heurísticas puras de bloqueio de campos sensíveis
│   │   │   └── sensitive-content.ts     # Filtro local de segredos/cartões (Luhn) antes de envio
│   │   └── text/
│   │       ├── chunker.ts               # Divisão por parágrafos preservando separadores exatos
│   │       └── diff-counter.ts          # Contagem determinística de correções aplicadas
│   ├── providers/                       # Implementações de AIProvider (uso exclusivo no background)
│   │   ├── http-client.ts               # fetch com AbortController, timeout e retry 429/5xx
│   │   ├── gemini-provider.ts           # Gemini API Free Tier (BYOK, x-goog-api-key, JSON schema)
│   │   ├── languagetool-provider.ts     # LanguageTool Public API v2 (fallback determinístico)
│   │   ├── chrome-builtin-provider.ts   # Stub inativo para Chrome Built-in AI (Proofreader)
│   │   └── provider-registry.ts         # Resolução de provedor ativo e fallback controlado
│   ├── background/                      # Service Worker MV3 (efêmero; único acesso à rede)
│   │   ├── index.ts                     # Registro síncrono de listeners top-level
│   │   ├── message-router.ts            # Validação de sender + schema + despacho
│   │   ├── revision-service.ts          # Orquestração: consentimento, chunking, rate limit, provider
│   │   ├── rate-limiter.ts              # Janela deslizante persistida em chrome.storage.session
│   │   └── storage-service.ts           # Acesso encapsulado a chrome.storage.local
│   ├── content/                         # Content Script (isolated world, Vanilla TS, 0 deps)
│   │   ├── index.ts                     # Bootstrap, listeners de foco e ciclo de vida
│   │   ├── field-detector.ts            # Detecção de campos editáveis + filtro sensível/canvas/código
│   │   ├── field-snapshot.ts            # Captura de texto, seleção/Range e detecção de concorrência
│   │   ├── text-applier.ts              # Substituição em input/textarea/contenteditable + cursor
│   │   ├── undo-manager.ts              # Histórico volátil em WeakMap (RAM) + restauração segura
│   │   ├── revision-client.ts           # Cliente tipado de mensageria chrome.runtime.sendMessage
│   │   └── ui/                          # UI isolada em Shadow DOM (sem innerHTML)
│   │       ├── shadow-host.ts           # Host único reaproveitável (<plain-text-host>)
│   │       ├── trigger-button.ts        # Ícone flutuante, estados (idle/loading/success/error)
│   │       ├── status-popover.ts        # Feedback de resultado, botão Desfazer e erros pt-BR
│   │       ├── tooltip.ts               # Tooltip educativo da 1ª utilização
│   │       └── styles.ts                # CSS encapsulado com CSSStyleSheet / <style>
│   ├── options/                         # Página de opções da extensão
│   │   ├── index.html
│   │   ├── index.ts                     # Gestão de provedor, chave BYOK, consentimento, blocklist
│   │   └── styles.css
│   └── shared/                          # Contratos e utilitários compartilhados entre contextos
│       ├── constants.ts                 # Limites, timeouts, versão de protocolo e termo LGPD
│       ├── logger.ts                    # Logger estruturado sanitizado (whitelist de campos)
│       ├── messages.ts                  # Contratos discriminados e validadores runtime
│       └── storage-schema.ts            # Tipos e validadores runtime para configurações
├── tests/
│   ├── unit/                            # Vitest (core, providers, background, content helpers)
│   └── e2e/                             # Playwright com extensão MV3 carregada em Chromium real
│       ├── fixtures/
│       │   └── playground.html          # Página local com input, textarea, contenteditable, sensíveis
│       └── extension.spec.ts
├── eslint.config.mjs
├── package.json
├── package-lock.json
├── playwright.config.ts
├── tsconfig.json
├── vitest.config.ts
└── wxt.config.ts
```

### Regras de Importação (Invariantes Arquiteturais)

| Camada            | Pode importar de                             | Proibido importar de                                                |
| ----------------- | -------------------------------------------- | ------------------------------------------------------------------- |
| `src/core/`       | `src/shared/`                                | `src/background/`, `src/content/`, `src/providers/`, `src/options/` |
| `src/providers/`  | `src/core/`, `src/shared/`                   | `src/content/`, `src/options/`                                      |
| `src/background/` | `src/core/`, `src/providers/`, `src/shared/` | `src/content/`, `src/options/`                                      |
| `src/content/`    | `src/core/` (regras puras), `src/shared/`    | `src/background/`, `src/providers/`, `src/options/`                 |
| `src/options/`    | `src/shared/`                                | `src/background/`, `src/content/`, `src/providers/`                 |

Essas fronteiras serão reforçadas por regra `no-restricted-imports` no ESLint na Fase 1.

---

## 3. Contratos e Fluxo de Dados

### 3.1 Fluxo Principal de Revisão

1. **Foco (`focusin`):** `field-detector.ts` verifica se o elemento é editável, visível, não está em domínio desabilitado e passa pelas heurísticas de `sensitive-field.ts` (incluindo exclusão de editores de código e canvas).
2. **Posicionamento do ícone:** `shadow-host.ts` posiciona o botão no canto direito interno do campo via `getBoundingClientRect()` + `ResizeObserver` + `scroll`/`resize` com `requestAnimationFrame`, sem alterar `element.style.*` do campo hospedeiro.
3. **Tooltip educativo:** exibido apenas se `hasSeenOnboardingTooltip === false`, com texto _"Dê dois cliques para corrigir"_, `role="tooltip"` e dispensa persistida após primeira interação.
4. **Duplo clique (`dblclick`):**
   - `mousedown` executa `event.preventDefault()` para preservar foco e seleção do campo.
   - `field-snapshot.ts` captura o texto alvo (seleção ativa se houver; caso contrário, conteúdo completo), o snapshot completo do campo e metadados de cursor/Range.
   - `sensitive-content.ts` roda localmente para bloquear segredos óbvios (chaves de API, blocos PEM, números de cartão válidos por Luhn) antes de qualquer envio ao Service Worker.
   - `revision-client.ts` envia `REVISE_TEXT` com `requestId` (UUID), `text` e `language: 'pt-BR'`.
5. **Processamento no Service Worker (`src/background/`):**
   - `message-router.ts` valida `sender.id === chrome.runtime.id`, `sender.tab.id`, origem permitida e schema em runtime.
   - `revision-service.ts` verifica domínio desabilitado, consentimento explícito vigente para o provedor escolhido e aplica rate limiting persistido em `chrome.storage.session`.
   - Para textos entre `CHUNK_TARGET_CHARS` (2.000) e `MAX_TEXT_LENGTH_CHARS` (10.000), `chunker.ts` divide por parágrafos preservando separadores exatos e processa sequencialmente sob o mesmo `AbortController`.
   - O `AIProvider` executa a chamada HTTP com timeout (`12_000 ms`), retry com backoff exponencial + jitter apenas para `429` e `5xx`, e passa toda saída por `output-validator.ts`.
   - Em caso de falha no provedor primário (ex.: Gemini indisponível/sem chave) e se o usuário tiver consentido explicitamente para o fallback LanguageTool, executa fallback controlado; nunca envia para terceiros sem consentimento específico daquele provedor.
6. **Aplicação e Concorrência no Content Script:**
   - Antes de aplicar, compara o estado atual do campo com o snapshot capturado. Se houve edição concorrente, **aborta a substituição** e exibe erro `CONCURRENT_EDIT_CONFLICT`.
   - Salva entrada anterior em `WeakMap<HTMLElement, UndoEntry>` (apenas RAM).
   - Aplica via `text-applier.ts` preservando `Ctrl+Z` nativo, quebras de linha, espaços e posição do cursor.
   - Exibe estado de sucesso (`"N correções"` / `"Sem correções"`) com botão temporário **"Desfazer"** (8 s ou até nova edição/foco perdido) e `aria-live="polite"`.

### 3.2 Catálogo Fechado de Erros (`RevisionErrorCode`)

- `CONSENT_REQUIRED` — Consentimento ainda não aceito para o provedor (ação: abrir Opções).
- `API_KEY_MISSING` — Chave do Gemini não configurada (ação: abrir Opções).
- `PROVIDER_DISABLED` — Provedor selecionado inativo (ex.: stub Chrome Built-in AI).
- `SENSITIVE_FIELD_BLOCKED` — Campo sensível bloqueado localmente.
- `SENSITIVE_CONTENT_DETECTED` — Possível segredo ou cartão detectado no texto antes do envio.
- `TEXT_TOO_LONG` — Texto acima de `10.000` caracteres (ação: selecionar trecho menor).
- `RATE_LIMITED` — Limite local ou HTTP 429 atingido (indica `retryAfterMs`).
- `TIMEOUT` — Tempo limite excedido (`12 s`).
- `NETWORK_ERROR` — Falha de rede ou offline.
- `PROVIDER_UNAVAILABLE` — Erro 5xx ou resposta inesperada do provedor.
- `INVALID_MODEL_OUTPUT` — Resposta rejeitada por `validateModelOutput` (prompt injection, HTML inesperado ou proporção anômala).
- `CONCURRENT_EDIT_CONFLICT` — Usuário editou o campo durante a revisão.
- `APPLY_FAILED` — Editor bloqueou mutação programática.
- `INVALID_PAYLOAD` — Mensagem interna inválida.

---

## 4. Plano Faseado de Execução

| Fase       | Escopo                                                                                                                                                                                                                                                          | Critérios de Verificação                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fase 0** | Plano detalhado, estrutura de pastas, ADRs 0001–0004 e alinhamento de conflitos com as skills.                                                                                                                                                                  | Aprovação das decisões e resolução do conflito `input[type=email]`.                                                                                     |
| **Fase 1** | Scaffold (`package.json`, `tsconfig.json`, ESLint flat config, Prettier, Vite build MV3, `manifest.ts`, `vitest.config.ts`, `playwright.config.ts`, ícones placeholder e scripts de CI local).                                                                  | `npm run ci:local` (typecheck, lint, `audit-manifest.mjs`, `check-secrets-and-sinks.mjs`, build e `npm audit`) verde.                                   |
| **Fase 2** | `src/core/security/sensitive-field.ts`, `src/content/field-detector.ts` e UI isolada em Shadow DOM (`shadow-host`, `trigger-button`, `tooltip`, `status-popover`, `styles`) com duplo clique e preservação de foco.                                             | Testes unitários de `sensitive-field` e UI + lint/typecheck verdes.                                                                                     |
| **Fase 3** | `src/core/ai/*`, `src/core/text/chunker.ts`, `src/core/security/sensitive-content.ts`, `src/providers/*` (Gemini, LanguageTool, Chrome Built-in stub) e `src/background/*` (router, rate limiter, storage, revision service).                                   | Testes unitários com mocks de `fetch` (`200`, `429`, `500`, timeout, JSON inválido, prompt injection) + lint/typecheck verdes.                          |
| **Fase 4** | `field-snapshot.ts`, `text-applier.ts`, `undo-manager.ts`, `diff-counter.ts`, integração completa no Content Script (substituição, `Ctrl+Z`, botão Desfazer, cursor, seleção parcial e bloqueio de edição concorrente).                                         | Testes unitários de substituição/concorrência/chunking + validação prática de técnicas documentada no ADR-0003.                                         |
| **Fase 5** | Página `src/options/` completa (seleção de provedor, chave BYOK mascarada com teste de conexão e remoção, idioma pt-BR, consentimento LGPD por provedor com aviso Gemini Free Tier e atribuição LanguageTool, revogação e blocklist de domínios).               | Testes unitários de storage/consentimento + auditoria de manifest/segredos.                                                                             |
| **Fase 6** | Suíte completa de testes unitários (Vitest) e E2E em Chromium real (Playwright com extensão carregada em `playground.html` + mocks via `context.route`), execução do checklist integral de `security-code-review` e relatório `docs/security-review-report.md`. | Pipeline completo verde: `typecheck` -> `lint` -> `audit-manifest` -> `check-secrets-and-sinks` -> `test:unit` -> `build` -> `test:e2e` -> `npm audit`. |
| **Fase 7** | Script de empacotamento `.zip` limpo (sem sourcemaps, sem `localhost`, compatível com Chrome e Edge), inspeção final do artefato e atualização do `README.md` com guia de instalação local e limitações conhecidas.                                             | Pacote `.zip` auditado, README completo e checklist final aprovado.                                                                                     |

---

## 5. Riscos Principais e Mitigações

- **Privacidade do Gemini Free Tier:** Termos de _Unpaid Services_ do Google permitem uso de prompts/respostas para melhoria de produtos e revisão humana. **Mitigação:** consentimento explícito destacado antes do primeiro envio, bloqueio de campos sensíveis + filtro local de segredos/Luhn, e interface `AIProvider` pronta para migrar para Groq (ZDR) ou Proxy próprio.
- **Editores ricos com estado interno (ProseMirror, Lexical, Draft.js, Slate):** mutações diretas no DOM podem dessincronizar o estado do editor ou quebrar `Ctrl+Z`. **Mitigação:** prioridade a `Selection`/`Range` + `execCommand('insertText')` com verificação pós-aplicação, fallback controlado e `WeakMap` de desfazer em RAM.
- **Limites da API pública do LanguageTool:** 20 req/min, 20.000 chars/req e 75.000 chars/min por IP, exigindo atribuição visível. **Mitigação:** rate limiter local no Service Worker, chunking <= 2.000 chars, uso como fallback e link de atribuição sem `rel="nofollow"` na página de Opções.
- **Dependência de Node.js >= 20 no ambiente local:** Node.js ainda não está instalado no PATH do ambiente atual; será necessário instalá-lo antes da Fase 1 para executar build, testes e scripts de auditoria.
