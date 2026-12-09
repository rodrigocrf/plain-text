# Agent Skills — Extensão MV3 de Revisão de Texto com IA

Conjunto de Agent Skills no padrão oficial do Google Antigravity (`.agents/skills/<nome>/SKILL.md`), projetado para conduzir o desenvolvimento **pronto para produção desde o primeiro prompt** de uma extensão Chromium (Chrome e Edge, Manifest V3) em **Vanilla TypeScript + Shadow DOM**.

## Ordem de prioridade

Todas as decisões técnicas seguem estritamente esta hierarquia:

1. **Cibersegurança (AppSec & Privacidade/LGPD)** — nenhuma funcionalidade ou otimização pode violar uma regra de segurança.
2. **Clean Code** — TypeScript `strict`, responsabilidades únicas, erros explícitos e baixa complexidade.
3. **Boas práticas de engenharia** — arquitetura modular, testabilidade, observabilidade sem vazamento de dados e automação de quality gates.

## Ordem recomendada de uso no ciclo de vida

| Fase | Skill principal | Skills de apoio | Quando aplicar |
| --- | --- | --- | --- |
| **1. Fundação e estrutura** | `extension-mv3-architecture` | `clean-code-typescript` | Ao criar o repositório, definir pastas, configurar build MV3, contratos de camadas e ADRs. |
| **2. Blindagem de plataforma** | `extension-security-hardening` | `extension-mv3-architecture` | Ao editar `manifest.json`, permissões, CSP, mensageria entre contextos, Shadow DOM e bloqueio de campos sensíveis. |
| **3. Integração de IA segura** | `llm-integration-security` | `extension-security-hardening`, `clean-code-typescript` | Ao implementar `AIProvider` (Groq, Gemini, Chrome Built-in AI, LanguageTool, Proxy de produção), chaves, defesa contra prompt injection, validação de saída e consentimento LGPD. |
| **4. Manipulação de texto e UI** | `text-field-integration` | `extension-security-hardening`, `clean-code-typescript` | Ao detectar `input`, `textarea`, `contenteditable` e editores ricos, renderizar o ícone/tooltip em Shadow DOM, preservar cursor e `Ctrl+Z`. |
| **5. Qualidade contínua de código** | `clean-code-typescript` | — | Em toda criação ou refatoração de código TypeScript, lint, formatação e commits. |
| **6. Testes e supply chain** | `testing-and-quality-gates` | `extension-security-hardening`, `llm-integration-security` | Ao escrever testes unitários/E2E, adicionar dependências, rodar `npm audit` e varrer segredos/sinks inseguros. |
| **7. Portão de commit e publicação** | `security-code-review` | Todas as anteriores | Obrigatório antes de cada commit relevante, PR ou publicação na Chrome Web Store e Microsoft Edge Add-ons. |

## Scripts automatizados incluídos

Os scripts funcionam em Node.js >= 20 sem dependências externas e podem ser integrados ao `package.json` e ao CI:

- **Auditoria do `manifest.json`:**
  ```bash
  node .agents/skills/extension-security-hardening/scripts/audit-manifest.mjs path/to/manifest.json
  ```
- **Varredura de segredos e sinks perigosos em todo o repositório:**
  ```bash
  node .agents/skills/testing-and-quality-gates/scripts/check-secrets-and-sinks.mjs .
  ```

## Como as skills se complementam

- `extension-mv3-architecture` define **onde** cada módulo vive e **quem** pode importar quem; `extension-security-hardening` garante **como** esses módulos se comunicam sem confiar em páginas hostis.
- `llm-integration-security` trata o texto do usuário como entrada não confiável e a resposta do modelo como saída não confiável; `text-field-integration` aplica essa saída validada no DOM sem `innerHTML` e preservando `Ctrl+Z`.
- `clean-code-typescript` padroniza a escrita do código; `testing-and-quality-gates` automatiza a verificação contínua; `security-code-review` consolida tudo como portão final antes de commitar ou publicar nas lojas.
