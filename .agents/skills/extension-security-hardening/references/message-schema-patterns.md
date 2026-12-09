# Contratos de Mensagens e Validação de `sender`

Toda comunicação entre Content Script / Options e Service Worker deve passar por um único roteador central com validação estrita em tempo de execução (runtime validation — tipos TypeScript sozinhos desaparecem após compilação).

## 1. Verificação obrigatória de `sender`

```ts
export function isTrustedContentSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id) return false;
  if (typeof sender.tab?.id !== 'number') return false;
  // Evita aceitar mensagens de páginas internas privilegiadas sem intenção
  const url = sender.url ?? '';
  return url.startsWith('https://') || url.startsWith('http://localhost');
}

export function isTrustedExtensionPageSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id) return false;
  const expectedPrefix = `chrome-extension://${chrome.runtime.id}/`;
  return (sender.url ?? '').startsWith(expectedPrefix);
}
```

## 2. Envelope discriminado por `type`

Use uniões discriminadas com versão de protocolo e limites explícitos:

```ts
export const MAX_TEXT_LENGTH = 10_000;

export type RuntimeRequest =
  | {
      type: 'REVISE_TEXT';
      requestId: string;
      text: string;
      language: 'pt-BR' | 'en-US' | 'es-ES' | 'auto';
    }
  | {
      type: 'GET_PUBLIC_CONFIG';
      requestId: string;
    };
```

## 3. Regras de validação de payload

1. Rejeitar qualquer objeto que não seja plain object (`typeof msg === 'object' && msg !== null && !Array.isArray(msg)`).
2. Rejeitar `type` desconhecido (whitelist fechada).
3. Validar `requestId` (string não vazia, comprimento máximo 64, formato UUID/alfanumérico).
4. Validar `text`: string não vazia, `text.trim().length > 0` e `text.length <= MAX_TEXT_LENGTH`.
5. Nunca aceitar `apiKey`, `endpointUrl` ou `systemPrompt` vindos do Content Script — configurações sensíveis são lidas exclusivamente pelo Service Worker a partir de `chrome.storage.local` (gravadas pela página `options` autenticada como `isTrustedExtensionPageSender`).
