# Fixtures E2E para Extensões MV3 com Playwright

## 1. Carregamento da extensão em contexto persistente

```ts
import { chromium, test as base, type BrowserContext } from '@playwright/test';
import path from 'node:path';

export const test = base.extend<{ context: BrowserContext }>({
  context: async ({}, use) => {
    const extensionPath = path.resolve('dist');
    const context = await chromium.launchPersistentContext('', {
      headless: false, // Extensões MV3 exigem Chromium com --headless=new ou headed
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });
    await use(context);
    await context.close();
  },
});
```

## 2. Cenários obrigatórios na página fixture HTML local

Crie uma página estática servida em `http://127.0.0.1:<porta>/fixture.html` contendo:
1. `<input type="text">` comum — deve exibir ícone ao focar, mostrar tooltip na 1ª vez e corrigir no duplo clique.
2. `<textarea>` com erro ortográfico em pt-BR — deve substituir texto, manter foco e restaurar original ao pressionar `Control+z` (ou `Meta+z`).
3. `<div contenteditable="true">` com `<b>negrito</b>` e texto com erro — deve corrigir preservando a formatação.
4. `<input type="password">`, `<input autocomplete="cc-number">` e `<input autocomplete="one-time-code">` — o ícone **nunca** deve aparecer e nenhuma mensagem `REVISE_TEXT` deve ser enviada.
5. Mock de rede via `context.route(...)` interceptando o endpoint do provedor para testar estados `loading`, `success`, `429` (rate limit) e `timeout`.
