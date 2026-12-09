# Checklist Pré-Publicação (Chrome Web Store e Microsoft Edge Add-ons)

## 1. Conformidade de Manifesto e Build de Produção

- [ ] `host_permissions` de desenvolvimento (ex.: `http://localhost/*`) removidos do build de produção.
- [ ] Sourcemaps (`.map`) excluídos do pacote `.zip` enviado às lojas (ou gerados apenas para diagnóstico interno fora do zip).
- [ ] Nenhum arquivo `.env`, fixture de teste ou script de desenvolvimento presente dentro de `dist/`.
- [ ] Versão (`version`) incrementada seguindo SemVer e alinhada com `package.json`.

## 2. Política de Propósito Único (Single Purpose) e Permissões

- [ ] Descrição da loja reflete exatamente o propósito único: revisão ortográfica, pontuação e concordância em campos de texto.
- [ ] Cada permissão em `permissions` e `host_permissions` possui justificativa clara e concisa pronta para o formulário da Chrome Web Store e do Edge Partner Center.
- [ ] Permissões opcionais (`optional_host_permissions`) solicitadas apenas quando o usuário habilita o provedor correspondente.

## 3. Privacidade, LGPD e Uso Limitado de Dados

- [ ] Política de Privacidade pública (HTTPS) publicada e vinculada no painel das lojas e na página `options` da extensão.
- [ ] Declaração de práticas de privacidade nas lojas descreve com honestidade:
  - Coleta apenas do texto explicitamente enviado pelo usuário via duplo clique.
  - Compartilhamento estritamente com o provedor de revisão escolhido pelo usuário (ou nenhum compartilhamento no modo local).
  - Ausência de venda de dados, anúncios, rastreamento de histórico de navegação ou telemetria oculta.
- [ ] Fluxo de consentimento explícito testado em instalação limpa (*fresh profile*) tanto no Chrome quanto no Edge.
