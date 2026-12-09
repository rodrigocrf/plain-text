# ADR-0001: Escolha do Bundler e Pipeline de Build MV3 (WXT sobre Vite)

- **Data:** 2026-12-09
- **Status:** Aceito

## Contexto

A extensão Plain Text precisa gerar um único pacote Manifest V3 compatível com Google Chrome e Microsoft Edge, em TypeScript `strict`, respeitando:

- Isolamento rígido de camadas (`src/core/`, `src/providers/`, `src/background/`, `src/content/`, `src/options/`, `src/shared/`).
- Bundle enxuto e zero bibliotecas externas pesadas em runtime no Content Script (Vanilla TypeScript + Shadow DOM).
- Dependências mínimas com versões travadas em lockfile (`package-lock.json`) e validação contínua via `npm audit --audit-level=moderate`.
- Controle determinístico do `manifest.json` entre build de produção (sem `localhost`, Shadow DOM `closed`, CSP estrita) e build de testes E2E (permitindo `http://127.0.0.1/*` para fixtures do Playwright e Shadow DOM `open` sob modo de build explícito).

## Decisão

Adotar **WXT** (baseado em Vite) com a seguinte configuração de endurecimento e aderência à arquitetura:

1. **`srcDir: 'src'` e `imports: false`:** desabilita auto-imports mágicos para manter todas as importações 100% explícitas, auditáveis e compatíveis com `clean-code-typescript`.
2. **Entrypoints finos em `src/entrypoints/`:** `background.ts`, `content.ts` e `options/index.html` atuam apenas como adaptadores mínimos (sem lógica de negócio), delegando imediatamente para `src/background/`, `src/content/` e `src/options/` e preservando a matriz de fronteiras de `extension-mv3-architecture`.
3. **Manifesto gerado de forma tipada em `wxt.config.ts`:**
   - Modo produção (`wxt build`): `content_scripts.matches` restrito a `["https://*/*"]`, `host_permissions` estritamente limitado à origem HTTPS da API do Gemini (`https://generativelanguage.googleapis.com/*`), CSP `"script-src 'self'; object-src 'none';"` e Shadow DOM `closed`.
   - Modo E2E (`wxt build --mode e2e`): adiciona `http://127.0.0.1/*` e `http://localhost/*` apenas para fixtures locais do Playwright e ativa Shadow DOM `open` via `import.meta.env.MODE === 'e2e'`.
4. **Diretório de saída determinístico (`outDir: 'dist'`):** gera `dist/chrome-mv3/` (compatível com Chrome e Edge como extensão não empacotada) e empacotamento `.zip` via WXT/script limpo sem sourcemaps na Fase 7.
5. **Testes unitários com Vitest** (`vitest.config.ts` integrado aos aliases do projeto) e **E2E com Playwright** carregando `dist/chrome-mv3` em Chromium real.

## Alternativas consideradas

- **Opção A — WXT sobre Vite (escolhida):**
  - _Prós:_ Integração madura com MV3 e Vite, geração validada de `manifest.json`, HMR em desenvolvimento, empacotamento nativo (`.zip`) e caminho simplificado para futuros navegadores.
  - _Contras:_ Árvore de dependências de desenvolvimento maior do que Vite puro e convenção `entrypoints/` (mitigada mantendo entrypoints como wrappers finos).
- **Opção B — Vite puro com script multi-entry manual:**
  - _Prós:_ Menor número de dependências de desenvolvimento e controle manual linha a linha do bundler.
  - _Contras:_ Maior manutenção manual de scripts de build, sincronização de manifest/assets e ausência de fluxo nativo de desenvolvimento/empacotamento MV3.
- **Opção C — Vite + `@crxjs/vite-plugin`:**
  - _Prós:_ Integra `manifest.json` com Vite.
  - _Contras:_ Histórico de quebra entre versões do Vite e tendência a injetar recursos extras em `web_accessible_resources`.

## Consequências (Segurança, Manutenção e UX)

- **Positivas:** Pipeline moderno e padronizado para MV3 em Chrome e Edge, com configuração explícita (`imports: false`) e integração direta com Vitest e Playwright.
- **Negativas / Riscos aceitos:** Dependências transitivas adicionais em `devDependencies` trazidas pelo WXT; necessidade de garantir que WXT não injete permissões ou `web_accessible_resources` indesejados no `manifest.json` final.
- **Mitigações:** Auditoria obrigatória do `dist/chrome-mv3/manifest.json` gerado via `audit-manifest.mjs`, varredura de `dist/` via `check-secrets-and-sinks.mjs`, `npm audit --audit-level=moderate` e `.wxt/` ignorado no `.gitignore`.
