# Baseline de `tsconfig.json`, ESLint e Prettier

## `tsconfig.json` recomendado

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "isolatedModules": true,
    "skipLibCheck": true
  }
}
```

## Regras essenciais de ESLint (flat config)

- `@typescript-eslint/no-explicit-any`: `error`
- `@typescript-eslint/no-floating-promises`: `error`
- `@typescript-eslint/consistent-type-imports`: `error`
- `no-eval`: `error`
- `no-implied-eval`: `error`
- `no-new-func`: `error`
- `no-restricted-properties`: bloquear `innerHTML`, `outerHTML` e `insertAdjacentHTML`
- `no-console`: `warn` (permitir apenas wrapper de logger sanitizado)
- `complexity`: `["warn", 10]`
- `max-lines-per-function`: `["warn", { "max": 45, "skipBlankLines": true, "skipComments": true }]`

## Prettier baseline

```json
{
  "singleQuote": true,
  "semi": true,
  "trailingComma": "es5",
  "printWidth": 100,
  "tabWidth": 2
}
```
