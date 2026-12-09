---
name: clean-code-typescript
description: Impõe padrões de Clean Code em TypeScript strict para a extensão MV3, cobrindo tipagem estrita sem any, funções pequenas com responsabilidade única, eliminação de números mágicos, tratamento explícito de erros (Result e erros tipados), ESLint, Prettier e Conventional Commits. Use ao escrever, refatorar ou revisar qualquer arquivo .ts, configurar lint/formatação ou redigir mensagens de commit.
---

# Clean Code e Padrões TypeScript

## Objetivo

Manter a base de código legível, previsível e fácil de auditar em revisões de segurança — código obscuro ou permissivo em tipos esconde bugs e vulnerabilidades.

## Quando usar

- Ao criar ou editar qualquer arquivo `.ts` ou `.mjs`.
- Ao configurar `tsconfig.json`, ESLint, Prettier ou hooks de pré-commit.
- Ao refatorar funções longas, blocos `try/catch` ou lógica condicional complexa.
- Ao redigir mensagens de commit ou revisar pull requests.

## Instruções passo a passo

1. **Ative TypeScript estrito ao máximo:** siga `references/tsconfig-and-lint-baseline.md` (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitReturns: true`).
2. **Escreva funções pequenas e coesas:** cada função deve cumprir uma única responsabilidade (alvo <= 30–40 linhas, no máximo 2 níveis de aninhamento; use *early returns* / *guard clauses*).
3. **Elimine números mágicos e strings soltas:** extraia constantes nomeadas com unidade explícita (ex.: `REQUEST_TIMEOUT_MS = 12_000`, `MAX_TEXT_LENGTH_CHARS = 10_000`, `DOUBLE_CLICK_DEBOUNCE_MS = 300`).
4. **Trate erros de forma explícita:** siga `references/error-handling-patterns.md` — prefira `Result<T, AppError>` nas fronteiras de domínio/provedor, nunca engula exceções em `catch {}` vazios e nunca exponha stack traces crus ao usuário.
5. **Nomeie com clareza e intenção:** funções booleanas começam com `is`, `has`, `can` ou `should`; nomes descrevem o domínio (`isSensitiveInputField`, `validateModelOutput`), nunca abreviações crípticas (`chkFld`, `res2`).
6. **Padronize lint, formatação e commits:** execute ESLint + Prettier antes de concluir qualquer alteração e use **Conventional Commits** (`feat(content): ...`, `fix(security): ...`, `refactor(providers): ...`, `test(core): ...`).

## Proibições

- **Nunca** use `any`, `@ts-ignore` ou `@ts-nocheck` (use `unknown` + type guards quando o dado vier de fronteira externa).
- **Nunca** deixe blocos `catch` vazios ou que apenas façam `console.log(err)` sem propagar/tratar o erro.
- **Nunca** use `as Tipo` (*type assertion*) para "forçar" dados vindos de `JSON.parse`, `chrome.storage` ou `chrome.runtime.onMessage` — valide em runtime.
- **Nunca** misture efeitos colaterais de DOM/rede com regras puras de negócio na mesma função.

## Exemplos (Certo vs. Errado)

### Certo — `unknown` + validação + retorno explícito `Result`
```ts
const MAX_TEXT_LENGTH_CHARS = 10_000;

export function parseTextInput(raw: unknown): Result<string, ValidationError> {
  if (typeof raw !== 'string') {
    return err({ code: 'INVALID_TYPE', message: 'Texto deve ser string.' });
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TEXT_LENGTH_CHARS) {
    return err({ code: 'INVALID_LENGTH', message: 'Tamanho de texto fora do limite.' });
  }
  return ok(raw);
}
```

### Errado — `any`, número mágico e `catch` silencioso
```ts
// ❌ Sem validação, número mágico e erro engolido
export function parse(d: any) {
  try {
    if (d.length > 10000) return null;
    return d;
  } catch {}
}
```

## Checklist de verificação

- [ ] `tsc --noEmit` passa sem erros com `strict` e `noUncheckedIndexedAccess` ativos.
- [ ] Zero ocorrências de `any`, `@ts-ignore` ou `catch` vazio nos arquivos alterados.
- [ ] Nenhuma constante mágica sem nome descritivo e unidade.
- [ ] ESLint e Prettier passam sem avisos nem desvios de formatação.
- [ ] Mensagem de commit segue Conventional Commits com escopo claro.
