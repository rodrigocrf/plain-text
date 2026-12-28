import type { RevisionError, RevisionErrorCode } from '@/core/errors/app-error';

export interface UiErrorMessage {
  readonly text: string;
  readonly showOptionsAction: boolean;
  readonly showEditorAction?: boolean;
}

const STATIC_ERROR_MESSAGES: Readonly<Record<RevisionErrorCode, UiErrorMessage>> = {
  CONSENT_REQUIRED: {
    text: 'Aceite o termo de privacidade nas configurações antes de revisar.',
    showOptionsAction: true,
  },
  API_KEY_MISSING: {
    text: 'Configure sua chave de API nas configurações para revisar.',
    showOptionsAction: true,
  },
  API_KEY_INVALID: {
    text: 'Chave da API do Gemini inválida ou sem permissão. Revise nas configurações.',
    showOptionsAction: true,
  },
  MODEL_UNAVAILABLE: {
    text: 'Nenhum modelo Gemini compatível foi encontrado para esta chave. Teste a conexão nas configurações.',
    showOptionsAction: true,
  },
  PROVIDER_DISABLED: {
    text: 'O provedor selecionado ainda não está ativo. Escolha outro nas configurações.',
    showOptionsAction: true,
  },
  SENSITIVE_FIELD_BLOCKED: {
    text: 'Campo sensível protegido: nenhum dado foi enviado.',
    showOptionsAction: false,
  },
  SENSITIVE_CONTENT_DETECTED: {
    text: 'Possível chave ou cartão detectado no texto. Envio bloqueado por segurança.',
    showOptionsAction: false,
  },
  TEXT_TOO_LONG: {
    text: 'Texto acima de 10.000 caracteres. Selecione um trecho menor ou abra no Editor.',
    showOptionsAction: false,
    showEditorAction: true,
  },
  RATE_LIMITED: {
    text: 'Limite temporário atingido. Tente novamente em instantes.',
    showOptionsAction: false,
  },
  TIMEOUT: {
    text: 'A revisão demorou demais para responder. Tente novamente.',
    showOptionsAction: false,
  },
  NETWORK_ERROR: {
    text: 'Sem conexão com o serviço de revisão. Verifique sua internet.',
    showOptionsAction: false,
  },
  PROVIDER_UNAVAILABLE: {
    text: 'Serviço de revisão temporariamente indisponível. Tente novamente.',
    showOptionsAction: false,
  },
  INVALID_MODEL_OUTPUT: {
    text: 'A resposta recebida foi descartada por validação de segurança.',
    showOptionsAction: false,
  },
  CONCURRENT_EDIT_CONFLICT: {
    text: 'O texto mudou durante a revisão. Nenhuma alteração foi aplicada.',
    showOptionsAction: false,
  },
  APPLY_FAILED: {
    text: 'Este editor bloqueou a substituição automática do texto.',
    showOptionsAction: false,
  },
  INVALID_PAYLOAD: {
    text: 'Não foi possível processar o pedido de revisão.',
    showOptionsAction: false,
  },
};

export function formatRevisionErrorMessage(error: RevisionError): UiErrorMessage {
  if (error.code === 'RATE_LIMITED' && error.retryAfterMs !== undefined && error.retryAfterMs > 0) {
    const seconds = Math.max(1, Math.ceil(error.retryAfterMs / 1_000));
    return {
      text: `Limite temporário atingido. Tente novamente em ${String(seconds)} s.`,
      showOptionsAction: false,
    };
  }
  return STATIC_ERROR_MESSAGES[error.code];
}

export function formatCorrectionCountLabel(count: number): string {
  if (count <= 0) {
    return 'Sem correções';
  }
  if (count === 1) {
    return '1 correção';
  }
  return `${String(count)} correções`;
}
