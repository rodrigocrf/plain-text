---
name: security-code-review
description: Executa revisão obrigatória de segurança (AppSec, privacidade/LGPD, supply chain e políticas da Chrome Web Store e Microsoft Edge Add-ons) antes de cada commit relevante, pull request ou publicação. Use ao revisar diffs, preparar commits, auditar a extensão ou validar checklist pré-publicação nas lojas.
---

# Revisão de Segurança Pré-Commit e Pré-Publicação

## Objetivo

Atuar como portão final verificável antes de cada commit relevante e antes de cada submissão na Chrome Web Store e Microsoft Edge Add-ons, impedindo regressões de cibersegurança, privacidade ou conformidade.

## Quando usar

- Antes de finalizar um commit ou abrir pull request com alterações em `src/`, `manifest.json` ou `package.json`.
- Antes de gerar o pacote `.zip` de release para Chrome Web Store ou Microsoft Edge Add-ons.
- Ao revisar código gerado por agentes ou contribuidores externos.

## Instruções passo a passo

1. **Execute os auditores automatizados obrigatórios:**
   - Manifesto: `node .agents/skills/extension-security-hardening/scripts/audit-manifest.mjs <caminho/manifest.json>`
   - Segredos e sinks (repositório inteiro + `src/`): `node .agents/skills/testing-and-quality-gates/scripts/check-secrets-and-sinks.mjs .`
   - Supply chain e tipagem: `npm audit --audit-level=moderate`, `tsc --noEmit` e suíte de testes (`vitest` / `playwright`).
2. **Inspecione o diff (`git diff --staged`) contra as 7 superfícies críticas:**
   - **Permissões e CSP:** nenhuma permissão nova sem justificativa; CSP restritiva intacta.
   - **Isolamento e XSS:** zero `innerHTML`, zero código remoto, UI confinada ao Shadow DOM.
   - **Mensageria:** todo novo handler de `onMessage` valida `sender.id`, origem e schema.
   - **Campos sensíveis:** nenhuma regressão nos filtros de senha, cartão, OTP, CPF ou editores de código.
   - **LLM e chaves:** nenhuma chave no código/bundle; entrada isolada contra prompt injection; saída validada antes de tocar o DOM; logs sem texto do usuário.
   - **Privacidade/LGPD:** consentimento explícito preservado; zero telemetria oculta.
   - **Repositório público e higiene Git:** nenhum arquivo `.env`, `.agents/mcp_config.json`, chave privada (`*.pem`/`*.key`), token em URL de remote, caminho local com nome de usuário ou dado pessoal (PII) em commits, docs, fixtures ou workflows. Confirme que **GitHub Secret Scanning** e **Push Protection** estão ativos no repositório público.
3. **Para releases nas lojas, valide `references/store-submission-security-checklist.md`:** verifique Single Purpose, justificativas de permissão, divulgação de uso de dados e URL da Política de Privacidade.
4. **Classifique achados por severidade:** qualquer item **Crítico** ou **Alto** bloqueia o commit/release até correção e nova execução dos scripts.

## Proibições

- **Nunca** aprove um commit ou release com falha em `audit-manifest.mjs` ou `check-secrets-and-sinks.mjs`.
- **Nunca** faça "bypass" de checklist por pressa de entrega (segurança tem prioridade 1 sobre velocidade).
- **Nunca** publique pacote gerado sem inspecionar o diretório `dist/` final contra arquivos `.env`, sourcemaps expondo segredos ou permissões de desenvolvimento (`localhost`).
- **Nunca** salve tokens/chaves em `.agents/mcp_config.json`, `.git/config` (URLs de remote com token) ou tente "corrigir" um segredo vazado em repositório público apenas deletando-o no próximo commit — qualquer credencial exposta em histórico público deve ser **revogada imediatamente**.

## Exemplos (Certo vs. Errado)

### Certo — Relatório objetivo de revisão com evidência verificável
```text
[APROVADO PARA COMMIT]
- audit-manifest.mjs: 0 erros, 0 avisos
- check-secrets-and-sinks.mjs: 0 violações em src/
- Diff revisado: novo GroqProvider usa AbortController (12s), valida JSON de saída e lê chave somente de chrome.storage.local no Service Worker.
```

### Errado — Aprovação subjetiva sem executar verificações
```text
// ❌ Sem evidência objetiva nem verificação de scripts/diff
"O código parece seguro e limpo, pode commitar."
```

## Checklist de verificação

- [ ] `audit-manifest.mjs` retornou código `0` no manifesto de produção (sem `localhost` no release).
- [ ] `check-secrets-and-sinks.mjs` retornou código `0` na raiz do repositório (`.`) e no bundle `dist/`.
- [ ] `tsc --noEmit`, ESLint, testes unitários e `npm audit --audit-level=moderate` passaram.
- [ ] Diff revisado manualmente para `sender`, campos sensíveis, prompt injection, logs, LGPD e higiene de repositório público (`.gitignore`, ausência de `.env`, `mcp_config.json`, tokens e PII).
- [ ] Em repositório público, GitHub Secret Scanning + Push Protection estão ativos e `git remote -v` não contém credenciais na URL.
- [ ] Para publicação nas lojas, todos os itens de `references/store-submission-security-checklist.md` foram confirmados.
