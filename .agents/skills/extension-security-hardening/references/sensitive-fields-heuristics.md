# Heurísticas de Bloqueio de Campos Sensíveis

A detecção de campo sensível deve operar em modo **fail-closed**: na dúvida, **não** exibir o ícone e **não** ler o valor do campo.

## 1. Tipos de `<input>` sempre bloqueados

Permitir revisão apenas em `input` cujo `type` seja `text`, `search` (opcional, avaliar UX) ou ausente (padrão `text`), além de `textarea` e `contenteditable="true"`/`plaintext-only`.

Bloquear explicitamente:
`password`, `hidden`, `email`, `tel`, `number`, `url`, `date`, `datetime-local`, `month`, `week`, `time`, `file`, `color`, `range`, `checkbox`, `radio`, `submit`, `reset`, `button`, `image`.

## 2. Atributos `autocomplete` bloqueados

Bloquear qualquer campo cujo atributo `autocomplete` contenha um dos tokens:
- `current-password`, `new-password`, `one-time-code`
- `cc-name`, `cc-given-name`, `cc-additional-name`, `cc-family-name`, `cc-number`, `cc-exp`, `cc-exp-month`, `cc-exp-year`, `cc-csc`, `cc-type`
- `webauthn`, `username`

## 3. Padrões em `name`, `id`, `placeholder`, `aria-label` e `data-*`

Normalizar para minúsculas e bloquear quando houver match com expressões regulares de termos sensíveis (pt-BR e en):

```ts
export const SENSITIVE_ATTRIBUTE_PATTERN =
  /(pass(word|wd)?|senha|secret|token|api[-_]?key|otp|2fa|mfa|totp|pin|cvv|cvc|csc|card[-_]?num|cartao|cart[aã]o|credit|debit|iban|swift|routing|account[-_]?num|conta[-_]?banc|cpf|cnpj|ssn|rg|passaporte|passport|chav[e]?[-_]?pix|seed[-_]?phrase|private[-_]?key)/i;
```

## 4. Contexto do elemento e da página

- **Campos somente leitura ou desabilitados:** ignorar `disabled`, `readOnly` ou `aria-readonly="true"`.
- **Campos ocultos ou minúsculos:** ignorar se `offsetWidth === 0 || offsetHeight === 0` ou `getComputedStyle(el).visibility === 'hidden'`.
- **Atributos explícitos de opt-out:** respeitar `data-no-proofread`, `data-1p-ignore`, `data-lpignore="true"`, `spellcheck="false"` (avaliar se `spellcheck="false"` deve ser respeitado em editores de código como CodeMirror/Monaco — **sim**, nunca revisar editores de código).
- **Esquemas e domínios restritos:** nunca atuar em `chrome://`, `edge://`, `about:`, `file://` (salvo opt-in explícito), páginas de checkout/internet banking detectadas por política de lista de bloqueio configurável pelo usuário.

## 5. Proteção contra conteúdo sensível colado em campos comuns

Mesmo em um `textarea` comum, antes de enviar o texto ao provedor externo, executar um filtro leve local para detectar possíveis segredos óbvios (ex.: sequências tipo `sk-...`, `AIza...`, `gsk_...`, chaves privadas `-----BEGIN ... PRIVATE KEY-----`, números de cartão válidos pelo algoritmo de Luhn) e bloquear/alertar o usuário antes do envio.
