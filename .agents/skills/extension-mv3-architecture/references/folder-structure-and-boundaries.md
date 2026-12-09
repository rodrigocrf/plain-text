# Estrutura de Pastas e Fronteiras de Camadas (MV3)

## Árvore recomendada

```text
src/
├── manifest.json                 # Manifest V3 (fonte ou gerado pelo bundler)
├── core/                         # Domínio puro (ZERO dependência de chrome.* ou DOM)
│   ├── ai/
│   │   ├── ai-provider.ts        # Interface AIProvider e tipos RevisionInput/Output
│   │   ├── prompt-builder.ts     # Montagem isolada contra prompt injection
│   │   └── output-validator.ts   # Validação rígida da resposta do modelo
│   ├── security/
│   │   └── sensitive-field.ts    # Regras puras de detecção de campos sensíveis
│   └── errors/
│       └── app-error.ts          # Hierarquia tipada de erros e Result<T, E>
├── providers/                    # Implementações concretas de AIProvider (usadas só no background)
│   ├── groq-provider.ts
│   ├── gemini-provider.ts
│   ├── proxy-provider.ts         # Backend proxy de produção
│   ├── chrome-builtin-provider.ts
│   ├── languagetool-provider.ts
│   └── provider-registry.ts      # Seleção e fallback seguro
├── background/                   # Service Worker MV3 (efêmero)
│   ├── index.ts                  # Registro síncrono de listeners no top-level
│   ├── message-router.ts         # Validação de sender + schema + roteamento
│   ├── rate-limiter.ts           # Controle de taxa persistido em chrome.storage.session
│   └── storage-service.ts        # Acesso encapsulado a chrome.storage.local
├── content/                      # Content Script (isolated world)
│   ├── index.ts                  # Bootstrap e observadores de foco
│   ├── field-detector.ts         # Identificação de input/textarea/contenteditable
│   ├── text-applier.ts           # Substituição preservando cursor e Ctrl+Z
│   ├── undo-manager.ts           # Fallback de desfazer da extensão
│   └── ui/                       # Vanilla TS + Shadow DOM
│       ├── trigger-button.ts     # Ícone flutuante no canto direito do campo
│       ├── tooltip.ts            # Tooltip educativo na primeira utilização
│       └── styles.ts             # CSS encapsulado (Constructable Stylesheets / <style>)
├── options/                      # Página de configurações (BYOK, provedor, consentimento LGPD)
│   ├── index.html
│   └── index.ts
└── shared/                       # Contratos compartilhados (tipos, constantes, schemas)
    ├── messages.ts               # Tipos e validadores de mensagens runtime
    └── constants.ts              # Timeouts, limites de tamanho, versão do protocolo
```

## Regras de dependência (importação permitida)

| Camada | Pode importar de | Proibido importar de |
| --- | --- | --- |
| `src/core/` | `src/shared/` | `src/background/`, `src/content/`, `src/providers/`, `src/options/` |
| `src/providers/` | `src/core/`, `src/shared/` | `src/content/`, `src/options/` |
| `src/background/` | `src/core/`, `src/providers/`, `src/shared/` | `src/content/`, `src/options/` |
| `src/content/` | `src/core/` (apenas regras puras), `src/shared/` | `src/background/`, `src/providers/`, `src/options/` |
| `src/options/` | `src/shared/` | `src/background/`, `src/content/`, `src/providers/` |

## Notas de produção para MV3

- **Listeners no top-level:** `chrome.runtime.onMessage.addListener` e `chrome.runtime.onInstalled.addListener` devem ser registrados de forma síncrona no carregamento inicial de `src/background/index.ts`.
- **Bundle enxuto no Content Script:** evite importar bibliotecas grandes em `src/content/` para não degradar o tempo de carregamento de todas as abas visitadas pelo usuário.
- **Zero código remoto:** todo JS/CSS deve ser empacotado localmente no build da extensão.
