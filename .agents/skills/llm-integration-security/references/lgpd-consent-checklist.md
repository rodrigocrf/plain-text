# Checklist de Consentimento e Aderência à LGPD

## Princípios obrigatórios

1. **Minimização de dados:** enviar apenas o texto do campo explicitamente acionado pelo usuário (duplo clique no ícone) — nunca enviar URL da página, título da aba, cookies, seleção não solicitada ou campos vizinhos.
2. **Sem envio automático silencioso:** nenhuma revisão dispara apenas ao digitar ou focar um campo; o envio exige ação intencional do usuário (duplo clique no ícone).
3. **Consentimento explícito por provedor:** antes da primeira requisição a qualquer provedor externo (Groq, Gemini, LanguageTool ou Proxy próprio), apresentar um aviso claro contendo:
   - Nome do provedor e finalidade exclusiva (revisão ortográfica/gramatical em tempo real).
   - Se o provedor pode reter ou treinar com os dados (obrigatório destacar no Gemini Free Tier).
   - Link para a política de privacidade da extensão e do provedor escolhido.
   - Botão explícito de aceite (opt-in gravado com versão do termo e timestamp em `chrome.storage.local`).
4. **Revogação simples:** na página `options`, o usuário pode revogar o consentimento, trocar para modo local (quando disponível), apagar chaves salvas e desabilitar a extensão em domínios específicos.
5. **Zero telemetria por padrão:** não incluir Google Analytics, Sentry com captura de texto/DOM ou rastreadores de uso. Qualquer métrica futura só pode existir mediante opt-in separado e sem dados pessoais.
