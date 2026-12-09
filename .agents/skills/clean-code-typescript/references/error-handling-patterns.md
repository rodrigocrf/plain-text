# Padrões de Tratamento Explícito de Erros

## 1. Tipo `Result<T, E>`

```ts
export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
```

## 2. Catálogo fechado de códigos de erro

Use códigos semânticos (nunca exponha mensagens cruas da API ou stack traces na UI):

```ts
export type RevisionErrorCode =
  | 'CONSENT_REQUIRED'
  | 'SENSITIVE_FIELD_BLOCKED'
  | 'API_KEY_MISSING'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'PROVIDER_UNAVAILABLE'
  | 'INVALID_MODEL_OUTPUT'
  | 'CONCURRENT_EDIT_CONFLICT'
  | 'INVALID_PAYLOAD';

export interface RevisionError {
  readonly code: RevisionErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
}
```

## 3. Mapeamento para mensagem amigável na UI

A camada `src/content/ui/` traduz exclusivamente `RevisionErrorCode` para mensagens curtas em pt-BR (ex.: `RATE_LIMITED` -> *"Limite temporário atingido. Tente novamente em instantes."*), garantindo que nenhum detalhe sensível de rede ou de servidor vaze para o DOM da página.
