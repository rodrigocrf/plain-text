---
name: extension-security-hardening
description: Aplica hardening de cibersegurança para extensões Chromium Manifest V3, cobrindo permissões mínimas no manifest.json, CSP restritiva, isolamento de UI em Shadow DOM, prevenção de XSS (sem innerHTML/eval), validação de sender e schema em mensagens e bloqueio de campos sensíveis. Use ao editar manifest.json, manipular DOM no content script, trocar mensagens entre contextos ou decidir quais campos podem ser lidos.
---

# Hardening de Segurança em Extensões MV3

## Objetivo

Eliminar vulnerabilidades clássicas de extensões de navegador (XSS em páginas hostis, escalonamento de privilégios por mensagens forjadas, coleta acidental de senhas/cartões/OTPs e permissões excessivas) com controles verificáveis.

## Quando usar

- Ao criar ou alterar `manifest.json` (`permissions`, `host_permissions`, `content_security_policy`, `web_accessible_resources`).
- Ao implementar ou modificar listeners de `chrome.runtime.onMessage` ou `window.postMessage`.
- Ao renderizar qualquer elemento de UI da extensão dentro de páginas web.
- Ao definir quais campos de texto recebem o ícone de revisão ou têm conteúdo lido.

## Instruções passo a passo

1. **Aplique menor privilégio no `manifest.json`:**
   - Declare apenas as permissões estritamente necessárias (ex.: `storage`).
   - Justifique cada `host_permissions` por escrito; prefira `optional_host_permissions` ou `activeTab` quando o fluxo permitir.
   - Mantenha `web_accessible_resources` vazio ou restrito a assets estáticos mínimos (nunca exponha scripts de lógica ou páginas internas sem necessidade).
2. **Configure CSP restritiva:** defina `extension_pages` sem `'unsafe-inline'`, `'unsafe-eval'` ou domínios `http:` — use `script-src 'self'; object-src 'none';`.
3. **Isole toda UI da extensão em Shadow DOM (`mode: 'closed'` preferencialmente, ou `'open'` apenas quando exigido por testes E2E):** construa elementos com `document.createElement`, `textContent` e `setAttribute` validado.
4. **Valide `sender` e schema em toda mensagem no Service Worker:** siga `references/message-schema-patterns.md` — confirme `sender.id === chrome.runtime.id`, verifique origem esperada (`sender.tab` para mensagens do content script) e valide tipo/tamanho de todos os campos antes de processar.
5. **Bloqueie campos sensíveis antes de exibir o ícone ou ler valor:** aplique todas as heurísticas de `references/sensitive-fields-heuristics.md` (senhas, cartões, CVV, OTP/2FA, tokens, campos `autocomplete="off"` sensíveis, `data-sensitive`, páginas `chrome://`, `edge://` e `chrome-extension://`).
6. **Audite o manifesto automaticamente:** rode `node .agents/skills/extension-security-hardening/scripts/audit-manifest.mjs <caminho-do-manifest.json>` após qualquer alteração.

## Proibições

- **Nunca** use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` ou `setTimeout(string)`.
- **Nunca** carregue ou execute código remoto (scripts CDN, módulos externos ou prompts baixados sem verificação).
- **Nunca** confie em `window.postMessage` ou eventos customizados da página (`MAIN` world) sem validação estrita — prefira manter tudo no *isolated world* do Content Script.
- **Nunca** leia, armazene em memória ou envie o conteúdo de campos sensíveis, mesmo que o usuário clique no campo.
- **Nunca** adicione `<all_urls>` em `host_permissions` sem justificativa documentada em ADR e revisão explícita de segurança.

## Exemplos (Certo vs. Errado)

### Certo — Validação de `sender` e payload + DOM seguro
```ts
// Service Worker: validação antes de rotear
chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !sender.tab?.id) {
    return false;
  }
  const parsed = parseRevisionRequest(rawMsg);
  if (!parsed.ok) {
    sendResponse({ ok: false, errorCode: 'INVALID_PAYLOAD' });
    return false;
  }
  handleRevision(parsed.value).then(sendResponse);
  return true;
});

// UI no Shadow DOM: sem innerHTML
const badge = document.createElement('span');
badge.textContent = statusMessage;
```

### Errado — Mensagem sem validação e inserção via `innerHTML`
```ts
// ❌ Aceita qualquer remetente/payload e permite XSS na página
chrome.runtime.onMessage.addListener((msg: any, _sender, sendResponse) => {
  processText(msg.text).then(sendResponse);
  return true;
});

tooltip.innerHTML = `<strong>${errorMessage}</strong>`;
```

## Checklist de verificação

- [ ] `audit-manifest.mjs` executou com código de saída `0` (sem falhas críticas).
- [ ] Nenhuma ocorrência de `innerHTML`, `outerHTML`, `eval` ou `new Function` no código.
- [ ] Toda UI injetada está encapsulada em Shadow DOM.
- [ ] Todos os listeners `onMessage` verificam `sender.id === chrome.runtime.id` e validam schema/limites do payload.
- [ ] Campos de senha, cartão, CVV, OTP e páginas internas do navegador são ignorados antes de exibir o ícone ou ler texto.
