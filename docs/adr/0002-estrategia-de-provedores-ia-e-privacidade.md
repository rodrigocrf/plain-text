# ADR-0002: Estratégia de Provedores de IA, Resiliência e Privacidade (LGPD)

- **Data:** 2026-12-09
- **Status:** Aceito (atualizado para revisão exclusivamente por IA)

## Contexto

A extensão precisa revisar ortografia, pontuação, concordância verbal/nominal e coerência semântica contextual em português do Brasil (`pt-BR`) em tempo real usando uma camada gratuita de IA, mantendo a arquitetura desacoplada via interface `AIProvider`, sem chaves embutidas no código/bundle, com defesa contra prompt injection e aderência estrita à LGPD.

Em testes práticos iniciais, validou-se que corretores determinísticos baseados em regras/dicionário não entregam correção semântica e contextual completa (por exemplo, sugerindo palavras fora de contexto e deixando passar erros de concordância contextual). Assim, decidiu-se que a extensão executará revisão **exclusivamente por modelos de IA**.

Avaliação da documentação oficial atual:

- **Gemini API (Free Tier / Unpaid Services):** modelos Flash (`gemini-2.5-flash` / `gemini-2.5-flash-lite`) gratuitos via chave BYOK do Google AI Studio; suporta `system_instruction`, cabeçalho `x-goog-api-key` (evitando chave na URL) e saída estruturada JSON (`responseMimeType: "application/json"` + `responseSchema`). Limites por projeto (RPM, TPM, RPD com reset à meia-noite PT). **Ponto crítico de privacidade:** nos termos de _Unpaid Services_, o Google informa que prompts e respostas podem ser usados para melhorar produtos/modelos e revisados por humanos.
- **Chrome Built-in AI (`Proofreader` / `LanguageModel`):** 100% local (Gemini Nano), ainda em evolução (Origin Trial Chrome 141–145), com exigências altas de hardware (>= 22 GB livres em disco + GPU > 4 GB VRAM ou 16 GB RAM/4 cores) e suporte desigual no Microsoft Edge.
- **Groq (Free Tier):** alternativa futura compatível com a mesma interface `AIProvider` por não treinar com dados por padrão e oferecer Zero Data Retention (ZDR).

## Decisão

1. **Abstração única `AIProvider` (`src/core/ai/ai-provider.ts`):**
   - Contrato `revise(input: RevisionInput, signal: AbortSignal): Promise<Result<RevisionOutput, RevisionError>>` e `testConnection(signal: AbortSignal)`.
   - Nenhum código de Content Script ou domínio conhece detalhes de provedores específicos.
2. **Provedores implementados no MVP (executados exclusivamente no Service Worker):**
   - **Primário (ativo):** `GeminiProvider` via REST (`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`), com padrão `gemini-flash-latest` e **descoberta automática de modelo Flash ativo** via `GET /v1beta/models` (priorizando modelos Flash gratuitos vigentes como `gemini-3.5-flash-lite` / `gemini-3.8-flash` quando um identificador legado retorna 404), chave BYOK armazenada somente em `chrome.storage.local` e enviada exclusivamente no cabeçalho `x-goog-api-key`, `temperature: 0.1`, `system_instruction` fixa orientada à revisão semântica, ortográfica, de concordância e pontuação, texto do usuário isolado com delimitador randômico por requisição (`USER_TEXT_<uuid>`) e JSON estruturado (`{ "correctedText": string }`) via `responseMimeType` + `responseSchema`.
   - **Stub inativo:** `ChromeBuiltInProvider` implementado com contrato `AIProvider` e _feature detection_ preparada, retornando `PROVIDER_DISABLED` no MVP sem ativação automática.
3. **Defesa em profundidade na integração:**
   - Validação de saída (`validateModelOutput`) rejeita JSON malformado, respostas vazias, proporção de tamanho anômala (`> max(1.5x, len + 120)` ou `< 0.4x`), prefixos conversacionais não presentes na entrada, HTML/scripts/markdown inesperados e vazamento do delimitador.
   - Timeout de `12_000 ms` via `AbortController`; retry com backoff exponencial e jitter (máx. 2 tentativas) **apenas para HTTP 429 e 5xx**.
   - Rate limiter local (janela deslizante persistida em `chrome.storage.session`) com teto conservador (15 req/min para revisões explícitas e teto brando de 10 req/min para pré-análises em segundo plano, reservando cota para o duplo clique) para respeitar cotas gratuitas e sobreviver à suspensão do Service Worker.
   - Pré-análise em tempo real por IA (opcional, configurável em Opções, ativa apenas com consentimento vigente): após pausa calibrada na digitação (`900 ms` padrão, `450 ms` após pontuação final, `250 ms` ao focar campo), consulta o `RevisionService` via `PREVIEW_REVISION` (com `AbortController` por aba cancelando rascunhos superados, `maxRetries: 1`, timeout de `18 s`, modo compacto pedindo apenas `{"correctedText":"..."}` sem `explanations` verbosas para reduzir latência — com descrições de regra geradas localmente em `< 1 ms` por `correction-describer.ts` — e cache incremental por parágrafo, linha e sentença no `RevisionService`). O preview retorna os spans de erro (`computeErrorSpansFromDiff`) **e** o `correctedText` já validado para cache exclusivo na RAM volátil da aba (`WeakMap` por campo, nunca em `chrome.storage`), atuando como **fonte única de verdade** para o duplo clique (paridade exata entre badge e correção mesmo após suspensão do Service Worker). Enquanto a pré-análise por IA está pendente ou degradada (`skipReason`: `rate_limited`, `transient_error` ou `unavailable`), o badge sinaliza estado honesto (`…` analisando ou `N+` parcial) e o cartão de resumo exibe aviso transparente em vez de apresentar a contagem local como final.
   - Textos longos: limite máximo total de `10_000` caracteres (`MAX_TEXT_LENGTH_CHARS`), com divisão em blocos por parágrafo (`CHUNK_TARGET_CHARS = 2_000`) preservando separadores originais.
4. **Consentimento LGPD obrigatório:**
   - Antes do primeiro envio ao Gemini, o usuário precisa aceitar consentimento explícito (gravado com `consentVersion` e `acceptedAt` em `chrome.storage.local`).
   - O termo do Gemini Free Tier destaca de forma proeminente a política de _Unpaid Services_ (uso para melhoria/treinamento e revisão humana).

## Alternativas consideradas

- **Opção A — Corretor determinístico externo como fallback:** descartada por não realizar correção semântica/contextual completa em `pt-BR` e exigir permissão de host adicional.
- **Opção B — Groq Free Tier ou Proxy próprio:** permanecem suportáveis sem refatoração arquitetural via `AIProvider` em iterações futuras.

## Consequências (Segurança, Manutenção e UX)

- **Positivas:** Qualidade semântica, ortográfica, de concordância e pontuação consistente em `pt-BR`; redução da superfície de permissões (`host_permissions` restrito a 1 única origem HTTPS); zero segredos no repositório/bundle; proteção contra prompt injection e vazamento de logs.
- **Negativas / Riscos aceitos:** Exige chave BYOK do Google AI Studio para revisão no MVP; no Gemini Free Tier, dados enviados estão sujeitos aos termos de _Unpaid Services_ do Google.
- **Mitigações:** Aviso LGPD explícito e revogável (atualizado para `2026-12-14-v2` detalhando o duplo clique e a pré-análise opcional por IA após pausa), filtro local de campos sensíveis e de conteúdo sensível colado (chaves/cartões) antes de sair do navegador, e interruptor dedicado nas Configurações para restringir o sublinhado em tempo real ao modo 100% offline.
