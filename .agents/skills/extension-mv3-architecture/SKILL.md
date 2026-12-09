---
name: extension-mv3-architecture
description: Define a arquitetura pronta para produção de extensões Chromium Manifest V3 (Chrome e Edge) em Vanilla TypeScript, separando Content Script, Service Worker, UI em Shadow DOM, camada AIProvider e domínio. Use ao estruturar pastas, configurar o bundler MV3, criar novos módulos, desenhar comunicação entre contextos ou registrar decisões arquiteturais (ADRs).
---

# Arquitetura Manifest V3 (Chrome e Edge)

## Objetivo

Garantir uma arquitetura modular, desacoplada e pronta para produção desde o primeiro commit, respeitando o modelo de processos isolados do Manifest V3 (Service Worker efêmero, Content Script em *isolated world* e UI em Vanilla TypeScript + Shadow DOM).

## Quando usar

- Ao inicializar o repositório, a árvore de pastas ou o pipeline de build (Vite/CRXJS, WXT ou esbuild).
- Ao criar novos recursos que atravessem mais de um contexto (Content Script, Service Worker, Options/Popup).
- Ao integrar um novo provedor de IA (`AIProvider`) ou modo de operação (BYOK, Proxy de produção, IA local ou fallback).
- Ao tomar decisões arquiteturais relevantes que exijam registro em ADR.

## Instruções passo a passo

1. **Separe estritamente os contextos de execução:** consulte `references/folder-structure-and-boundaries.md` antes de criar qualquer pasta ou importação.
2. **Mantenha o domínio (`src/core/`) agnóstico de navegador:** regras de validação, detecção de campos sensíveis, sanitização de saída e a interface `AIProvider` nunca devem depender de `chrome.*` ou `window`.
3. **Concentre rede e segredos no Service Worker (`src/background/`):** toda chamada HTTP para provedores de IA ou proxy de produção deve partir exclusivamente do Service Worker, nunca do Content Script.
4. **Trate o Service Worker como efêmero:** nunca armazene estado crítico (chaves, preferências, histórico de rate limit) apenas em variáveis em memória; persista em `chrome.storage.local` ou `chrome.storage.session`.
5. **Isole a UI injetada em Vanilla TypeScript + Shadow DOM (`src/content/ui/`):** não adicione frameworks pesados (React/Vue) ao Content Script; use Web Components ou classes DOM puras com CSS encapsulado.
6. **Garanta compatibilidade Chrome + Edge:** use exclusivamente APIs padrão de Manifest V3 (`chrome.*`) e faça *feature detection* antes de usar APIs experimentais como `LanguageModel` / `Proofreader`.
7. **Registre decisões relevantes em ADRs curtos:** use `references/adr-template.md` em `docs/adr/` para decisões de segurança, provedores de IA, persistência ou build.

## Proibições

- **Nunca** faça `fetch()` para APIs de IA ou proxy diretamente a partir do Content Script.
- **Nunca** importe módulos de `src/background/` dentro de `src/content/` ou vice-versa (compartilhe apenas tipos/contratos via `src/shared/`).
- **Nunca** use `chrome.storage.sync` para armazenar chaves de API, tokens de sessão ou histórico de textos.
- **Nunca** acople código de UI ou Content Script a um provedor específico (ex.: importar `GroqProvider` fora de `src/providers/`).
- **Nunca** dependa de estado global em memória no Service Worker para lógica que precisa sobreviver à suspensão do worker (~30 s de inatividade).

## Exemplos (Certo vs. Errado)

### Certo — Content Script solicita revisão via contrato tipado ao Service Worker
```ts
// src/content/revision-client.ts
import type { RevisionRequest, RevisionResponse } from '@/shared/messages';

export async function requestRevision(payload: RevisionRequest): Promise<RevisionResponse> {
  return chrome.runtime.sendMessage<RevisionRequest, RevisionResponse>(payload);
}
```

### Errado — Content Script chamando API externa diretamente
```ts
// ❌ Expõe fluxo de rede à origem da página, viola CSP do site e mistura responsabilidades
const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
  headers: { Authorization: `Bearer ${apiKey}` },
});
```

## Checklist de verificação

- [ ] A árvore de diretórios respeita os limites de `references/folder-structure-and-boundaries.md`.
- [ ] `src/core/` compila sem referências a `chrome.*` ou APIs de DOM da página.
- [ ] Toda requisição HTTP externa ocorre exclusivamente em `src/background/` via `AIProvider`.
- [ ] Nenhum estado essencial depende apenas de memória volátil do Service Worker.
- [ ] A UI do Content Script usa Vanilla TypeScript + Shadow DOM sem frameworks externos.
- [ ] Decisões arquiteturais relevantes possuem ADR curto em `docs/adr/`.
