# Plain Text

Extensão **open source** (Chromium Manifest V3) para **Google Chrome** e **Microsoft Edge** focada em revisão ortográfica, gramatical e de pontuação diretamente em campos de texto da web, construída em **Vanilla TypeScript + Shadow DOM** com foco em cibersegurança e privacidade (_privacy by design_ / LGPD).

---

## Principais Diretrizes do Projeto

- **Segurança em primeiro lugar:** isolamento estrito em Shadow DOM, ausência de `innerHTML`/`eval`, menor privilégio no `manifest.json`, validação de mensagens entre contextos e bloqueio automático de campos sensíveis (senhas, cartões, CVV, códigos 2FA/OTP).
- **Privacidade e LGPD:** nenhum texto é enviado automaticamente ao digitar; a revisão ocorre apenas sob ação explícita do usuário e mediante consentimento transparente para o provedor escolhido (IA local do navegador, BYOK ou proxy).
- **Código aberto e auditável:** TypeScript estrito, zero dependências desnecessárias em runtime no Content Script e verificações automatizadas de segredos e manifesto.

---

## Instalação no Navegador

> **Espaço reservado para o guia completo de instalação do usuário final** _(será detalhado conforme os artefatos de build e publicação nas lojas forem disponibilizados)._

### 1. Instalação via lojas oficiais _(em breve)_

- **Google Chrome:** link da _Chrome Web Store_ (a definir)
- **Microsoft Edge:** link do _Microsoft Edge Add-ons_ (a definir)

### 2. Instalação manual (Modo Desenvolvedor / Código Fonte)

> _As instruções exatas de build (`npm install` / `npm run build`) e a pasta de saída serão preenchidas assim que a estrutura de código da aplicação for adicionada._

1. Baixe ou clone este repositório:
   ```bash
   git clone https://github.com/rodrigocrf/plain-text.git
   ```
2. Gere o pacote da extensão (passo de build a documentar).
3. Abra a página de extensões do seu navegador:
   - **Google Chrome:** acesse `chrome://extensions`
   - **Microsoft Edge:** acesse `edge://extensions`
4. Ative a chave **Modo do desenvolvedor** (_Developer mode_).
5. Clique em **Carregar sem compactação** (_Load unpacked_) e selecione a pasta de build da extensão.

---

## Arquitetura e Skills de Engenharia

Este repositório utiliza **Agent Skills** em [`.agents/skills/`](./.agents/skills/README.md) para padronizar arquitetura MV3, Clean Code em TypeScript, hardening de segurança, integração segura com LLMs, manipulação de campos de texto, testes automatizados e revisão de segurança pré-commit.
