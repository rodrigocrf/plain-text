---
name: llm-integration-security
description: Define a camada AIProvider segura para integração com LLMs gratuitos, IA local do Chrome, LanguageTool e proxy de produção, cobrindo armazenamento de chaves (BYOK em chrome.storage.local ou proxy), defesa contra prompt injection, validação rígida de saída, consentimento LGPD, timeout, rate limiting e logs sanitizados. Use ao criar ou alterar provedores de IA, prompts de revisão, validação de respostas, fluxo de consentimento ou tratamento de chaves.
---

# Integração Segura com LLMs e Privacidade (LGPD)

## Objetivo

Garantir que o envio de texto para provedores de IA (locais, BYOK ou via proxy de produção) seja resiliente a prompt injection, proteja segredos fora do bundle, valide toda saída antes de tocar o DOM e respeite a LGPD por padrão (*privacy by design*).

## Quando usar

- Ao criar ou manter a interface `AIProvider` e seus adapters (`GroqProvider`, `GeminiProvider`, `ProxyProvider`, `ChromeBuiltInAIProvider`, `LanguageToolProvider`).
- Ao redigir ou ajustar o system prompt de revisão ortográfica/gramatical.
- Ao implementar validação de resposta, timeouts, rate limiting ou fallback entre provedores.
- Ao implementar telas de configuração de chave de API, proxy ou fluxo de consentimento LGPD.

## Instruções passo a passo

1. **Implemente a abstração `AIProvider` única:** o domínio e o Service Worker dependem apenas de `AIProvider` (`revise(input, signal)`), permitindo trocar provedor ou adicionar proxy de produção sem alterar consumidores. Consulte `references/ai-providers-comparison.md` para critérios de escolha e requisitos de proxy de produção.
2. **Proteja chaves de API e credenciais:**
   - **Modo BYOK:** armazene a chave exclusivamente em `chrome.storage.local`, gravada pela página `options` e lida apenas no Service Worker. Nunca em `chrome.storage.sync`, `localStorage`, código-fonte ou bundle.
   - **Modo Proxy de produção:** mantenha as chaves de LLM somente no secret manager do servidor/edge worker; exija HTTPS/TLS, autenticação/anti-abuso (token de sessão ou Turnstile), rate limit por cliente e política estrita de *zero payload logging*.
3. **Trate o texto do usuário como dado não confiável (defesa contra prompt injection):** siga `references/prompt-injection-and-output-validation.md` — separe instruções do sistema do texto do usuário usando delimitadores únicos, instrua o modelo a retornar JSON estruturado (`{ "correctedText": "..." }`) e proíba explicitamente a execução de ordens contidas no texto.
4. **Valide rigorosamente a saída antes de retornar ao Content Script:**
   - Verifique tipo (`string`), tamanho (rejeite expansões anômalas > 1,5x ou truncamentos severos < 0,5x sem justificativa) e ausência de marcações/scripts inesperados (ex.: `<script`, `javascript:`, tags HTML que não existiam na entrada).
   - Se a validação falhar, rejeite com erro explícito e **não** modifique o campo do usuário.
5. **Exija consentimento explícito e aderência à LGPD:** siga `references/lgpd-consent-checklist.md` — antes do primeiro envio a qualquer provedor externo, exiba aviso claro informando qual provedor recebe o texto e se há retenção/treinamento; sem telemetria por padrão.
6. **Aplique resiliência e logs seguros:**
   - Toda requisição HTTP usa `AbortController` com timeout explícito (ex.: `12_000 ms`).
   - Aplique rate limiting no Service Worker (ex.: janela deslizante persistida em `chrome.storage.session`) e debounce no disparo.
   - Nunca registre texto do usuário, resposta do modelo ou chaves em `console.*` ou relatórios de erro — logue apenas `requestId`, `providerId`, `statusCode`, `latencyMs` e `errorCode`.

## Proibições

- **Nunca** embuta chaves de API, tokens ou URLs internas com segredos no código-fonte, `.env` commitado ou bundle final.
- **Nunca** concatene texto do usuário diretamente no `system prompt` sem isolamento estrutural.
- **Nunca** insira a resposta crua do LLM no campo de texto sem passar pelo validador de saída.
- **Nunca** envie texto do usuário para terceiros antes de registrar o consentimento explícito para aquele provedor.
- **Nunca** logue o conteúdo do texto revisado, a chave de API ou cabeçalhos `Authorization`.

## Exemplos (Certo vs. Errado)

### Certo — Timeout, isolamento de entrada e validação de saída
```ts
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

try {
  const raw = await provider.revise(
    { text: userText, language: 'pt-BR' },
    controller.signal
  );
  const validated = validateModelOutput(userText, raw.correctedText);
  if (!validated.ok) return err('INVALID_MODEL_OUTPUT');
  return ok(validated.value);
} finally {
  clearTimeout(timer);
}
```

### Errado — Chave hardcoded, prompt concatenado e log vazando texto
```ts
// ❌ Chave no bundle, vulnerável a prompt injection e vazamento de PII em log
const API_KEY = 'gsk_live_12345';
console.log('Revisando:', userText);
const prompt = `Corrija o texto: ${userText}`;
```

## Checklist de verificação

- [ ] Nenhuma chave de API aparece no repositório, histórico Git ou bundle gerado.
- [ ] A chave BYOK é armazenada apenas em `chrome.storage.local` e lida apenas pelo Service Worker.
- [ ] Se houver proxy de produção, ele aplica HTTPS, anti-abuso, rate limit e zero log de conteúdo.
- [ ] O prompt isola dados do usuário das instruções e exige saída estruturada.
- [ ] `validateModelOutput` bloqueia respostas vazias, expansões anômalas e injeção de HTML/scripts.
- [ ] O fluxo exige consentimento explícito por provedor antes do primeiro envio externo e não coleta telemetria por padrão.
- [ ] Todas as chamadas possuem `AbortController` com timeout, rate limiting e logs sem conteúdo do usuário.
