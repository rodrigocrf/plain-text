# ADR-0002: Estratégia de Provedores de IA, Resiliência e Privacidade (LGPD)

- **Data:** 2026-12-09
- **Status:** Aceito

## Contexto

A extensão precisa revisar ortografia, pontuação e concordância em português do Brasil (`pt-BR`) em tempo real usando uma camada gratuita, mantendo a arquitetura desacoplada via interface `AIProvider`, sem chaves embutidas no código/bundle, com defesa contra prompt injection e aderência estrita à LGPD.

Como não havia decisão prévia registrada no repositório, avaliamos a documentação oficial atual dos provedores gratuitos candidatos:

- **Gemini API (Free Tier / Unpaid Services):** modelos Flash (`gemini-2.5-flash` / `gemini-2.5-flash-lite`) gratuitos via chave BYOK do Google AI Studio; suporta `system_instruction`, cabeçalho `x-goog-api-key` (evitando chave na URL) e saída estruturada JSON (`responseMimeType: "application/json"` + `responseSchema`). Limites por projeto (RPM, TPM, RPD com reset à meia-noite PT). **Ponto crítico de privacidade:** nos termos de _Unpaid Services_, o Google informa que prompts e respostas podem ser usados para melhorar produtos/modelos e revisados por humanos.
- **LanguageTool Public API (`https://api.languagetool.org/v2/check`):** gratuita, sem chave, via HTTP `POST` com `language=pt-BR`. Limites oficiais: 20 req/min por IP, 20.000 caracteres/req e 75.000 caracteres/min por IP (até 30 palavras incorretas com sugestão por requisição). Exige link visível de atribuição para `https://languagetool.org` sem `rel="nofollow"`.
- **Chrome Built-in AI (`Proofreader` / `LanguageModel`):** 100% local (Gemini Nano), mas ainda em evolução (Origin Trial Chrome 141–145), com exigências altas de hardware (>= 22 GB livres em disco + GPU > 4 GB VRAM ou 16 GB RAM/4 cores) e suporte desigual no Microsoft Edge.
- **Groq (Free Tier):** alternativa recomendada pela skill `llm-integration-security` por não treinar com dados por padrão e oferecer controle de Zero Data Retention (ZDR), mantendo limites gratuitos típicos (~30 RPM / 1.000 RPD por modelo).

## Decisão

1. **Abstração única `AIProvider` (`src/core/ai/ai-provider.ts`):**
   - Contrato `revise(input: RevisionInput, signal: AbortSignal): Promise<Result<RevisionOutput, RevisionError>>` e `testConnection?(signal: AbortSignal)`.
   - Nenhum código de Content Script ou domínio conhece detalhes de provedores específicos.
2. **Provedores implementados no MVP (executados exclusivamente no Service Worker):**
   - **Primário:** `GeminiProvider` usando `gemini-2.5-flash` via REST (`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`), chave BYOK armazenada somente em `chrome.storage.local` e enviada exclusivamente no cabeçalho `x-goog-api-key`, `temperature: 0.1`, `system_instruction` fixa, texto do usuário isolado com delimitador randômico por requisição (`USER_TEXT_<uuid>`) e JSON estruturado (`{ "correctedText": string }`) via `responseMimeType` + `responseSchema`.
   - **Fallback:** `LanguageToolProvider` usando `POST https://api.languagetool.org/v2/check` (`language=pt-BR`, `application/x-www-form-urlencoded`), aplicando substituições não sobrepostas de trás para frente com validação rígida do texto final. Inclui link visível de atribuição (`https://languagetool.org`) sem `rel="nofollow"` na página de Opções.
   - **Stub inativo:** `ChromeBuiltInProvider` implementado com contrato `AIProvider` e _feature detection_ preparada, retornando `PROVIDER_DISABLED` no MVP sem ativação automática.
3. **Defesa em profundidade na integração:**
   - Validação de saída (`validateModelOutput`) rejeita JSON malformado, respostas vazias, proporção de tamanho anômala (`> max(1.5x, len + 120)` ou `< 0.4x`), prefixos conversacionais não presentes na entrada, HTML/scripts/markdown inesperados e vazamento do delimitador.
   - Timeout de `12_000 ms` via `AbortController`; retry com backoff exponencial e jitter (máx. 2 tentativas) **apenas para HTTP 429 e 5xx**.
   - Rate limiter local (janela deslizante persistida em `chrome.storage.session`) com teto conservador (ex.: 15 req/min por padrão) para respeitar cotas gratuitas e sobreviver à suspensão do Service Worker.
   - Textos longos: limite máximo total de `10_000` caracteres (`MAX_TEXT_LENGTH_CHARS`), com divisão em blocos por parágrafo (`CHUNK_TARGET_CHARS = 2_000`) preservando separadores originais.
4. **Consentimento LGPD por provedor:**
   - Antes do primeiro envio a qualquer provedor externo, o usuário precisa aceitar consentimento explícito específico para aquele provedor (gravado com `consentVersion` e `acceptedAt` em `chrome.storage.local`).
   - O termo do Gemini Free Tier destaca de forma proeminente a política de _Unpaid Services_ (uso para melhoria/treinamento e revisão humana).
   - Fallback para LanguageTool só dispara se o usuário também tiver habilitado e consentido explicitamente com o LanguageTool.

## Alternativas consideradas

- **Opção A — Groq Free Tier como primário no MVP:** melhor postura de privacidade em nuvem gratuita (sem treinamento por padrão), mas diverge da diretriz inicial do MVP que especificou Gemini Free Tier na ausência de decisão anterior. Graças à interface `AIProvider`, `GroqProvider` pode ser adicionado em iteração seguinte sem refatorar a arquitetura (ou adotado já na Fase 3 se o mantenedor preferir).
- **Opção B — Apenas LanguageTool sem LLM:** menor risco de alucinação/prompt injection, mas capacidade inferior em concordância contextual e pontuação natural em `pt-BR`, além de limite compartilhado por IP na API pública.

## Consequências (Segurança, Manutenção e UX)

- **Positivas:** Qualidade elevada em `pt-BR`, zero segredos no repositório/bundle, proteção contra prompt injection e vazamento de logs, e portabilidade futura para Groq, Proxy próprio ou IA local do Chrome.
- **Negativas / Riscos aceitos:** No Gemini Free Tier, dados enviados estão sujeitos aos termos de _Unpaid Services_ do Google; a API pública do LanguageTool pode sofrer `429` em redes corporativas/NAT compartilhado.
- **Mitigações:** Aviso LGPD explícito e revogável por provedor, filtro local de campos sensíveis e de conteúdo sensível colado (chaves/cartões) antes de sair do navegador, e ausência de envio automático ao digitar (apenas sob duplo clique explícito).
