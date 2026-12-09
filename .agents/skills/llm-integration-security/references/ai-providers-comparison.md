# Comparativo de Provedores de IA e Arquitetura de Produção

## 1. Matriz de provedores (baseada em documentação oficial)

| Provedor | Modelo de acesso | Privacidade / LGPD | Latência | Qualidade pt-BR | Papel recomendado |
| --- | --- | --- | --- | --- | --- |
| **Groq (Free / Dev)** | BYOK ou Proxy | Não retém inferências por padrão e não treina; oferece toggle de **Zero Data Retention (ZDR)**. Processamento nos EUA. | Muito baixa (LPU). | Muito boa (Qwen / GPT-OSS 120B). | Provedor principal recomendado para baixa latência + melhor privacidade em nuvem gratuita. |
| **Gemini API** | BYOK ou Proxy | **Atenção:** no tier gratuito (*Unpaid Services*), dados podem ser usados para melhoria/treinamento; no tier pago (*Paid Services*), não há treinamento. | Baixa a moderada. | Excelente. | Provedor alternativo de altíssima qualidade em pt-BR (com aviso explícito no tier gratuito ou uso via Proxy em conta paga). |
| **Chrome Built-in AI** | Local no navegador | Máxima (100% on-device). | Baixa após carga. | Limitada/variável em pt-BR; exige desktop com >= 22 GB livres e GPU > 4 GB ou 16 GB RAM; Edge só Canary/Dev. | Modo offline/privado opcional quando `availability() === 'available'`. |
| **LanguageTool Public API** | Sem chave (`api.languagetool.org/v2/check`) | Envia texto a terceiros (exige aviso de privacidade). | Baixa. | Excelente em ortografia/pontuação/concordância determinística; sem reescrita estilística. | Fallback determinístico e opção zero-configuração (respeitando limite de 20 req/min e 20 KB/req). |
| **OpenRouter (`:free`)** | BYOK | Depende do provedor upstream (muitos retêm/treinam). | Variável. | Instável (catálogo `:free` rotativo). | Não recomendado como padrão de produção (50 RPD sem compra prévia de créditos). |

## 2. Requisitos de produção para BYOK vs. Proxy Próprio

A interface `AIProvider` deve suportar ambos os modos desde a estrutura inicial:

### Modo BYOK (`chrome.storage.local`)
- Chave inserida pelo usuário na página `options` (input `type="password"` com máscara).
- Validação de conectividade antes de salvar (chamada de teste mínima sem enviar texto do usuário).
- Botão explícito de "Remover chave" que limpa `chrome.storage.local` imediatamente.

### Modo Proxy de Produção (`ProxyProvider`)
Quando a extensão operar com backend próprio (ex.: Cloudflare Workers / Cloud Run):
1. **Segredos no servidor:** chaves dos provedores ficam apenas no secret manager do backend, com rotação periódica.
2. **Proteção contra abuso:** autenticação de cliente ou desafio anti-bot + rate limit por IP/usuário + limite rígido de tamanho de payload (`MAX_TEXT_LENGTH`).
3. **Zero retenção de texto:** middleware de log nunca persiste corpo de requisição/resposta; registrar apenas métricas agregadas (latência, status HTTP, código de erro).
4. **CORS restrito:** aceitar apenas `Origin: chrome-extension://<ID-DA-EXTENSAO>` (e o ID correspondente no Edge Add-ons).
5. **LGPD:** publicar Política de Privacidade detalhando suboperadores (provedor de nuvem + provedor de LLM), finalidade exclusiva de revisão em tempo real e descarte imediato após a resposta.
