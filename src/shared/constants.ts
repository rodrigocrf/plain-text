export const PROTOCOL_VERSION = 1 as const;

export const SUPPORTED_LANGUAGE = 'pt-BR' as const;

export const MAX_TEXT_LENGTH_CHARS = 10_000;
export const CHUNK_TARGET_CHARS = 2_000;
export const MAX_REQUEST_ID_LENGTH = 64;

export const REQUEST_TIMEOUT_MS = 12_000;
export const REALTIME_AI_PREVIEW_TIMEOUT_MS = 10_000;
export const RETRY_BASE_DELAY_MS = 600;
export const MAX_RETRY_ATTEMPTS = 2;
export const REALTIME_AI_PREVIEW_MAX_RETRIES = 1;

export const RATE_LIMIT_MAX_REQUESTS = 15;
export const PREVIEW_RATE_LIMIT_MAX_REQUESTS = 10;
export const RATE_LIMIT_WINDOW_MS = 60_000;

export const DOUBLE_CLICK_DEBOUNCE_MS = 300;
export const SINGLE_CLICK_PREVIEW_DELAY_MS = 220;
export const HOVER_CARD_HIDE_DELAY_MS = 140;
export const MAX_ISSUE_DESCRIPTION_CHARS = 180;
export const MAX_ISSUE_SUGGESTION_CHARS = 120;
export const REALTIME_SPELLCHECK_DEBOUNCE_MS = 220;
export const REALTIME_AI_PREVIEW_DEBOUNCE_MS = 1_500;
export const REALTIME_AI_PREVIEW_SENTENCE_END_DEBOUNCE_MS = 750;
export const REALTIME_AI_PREVIEW_FOCUS_DELAY_MS = 650;
export const REALTIME_AI_PREVIEW_MIN_CHARS = 4;
export const PREVIEW_ERROR_BACKOFF_MS = 15_000;
export const PREVIEW_MAX_AUTO_RETRY_DELAY_MS = 65_000;
export const WARMUP_THROTTLE_MS = 20_000;
export const CORRECTION_HIGHLIGHT_DURATION_MS = 4_500;
export const UNDO_TOAST_DURATION_MS = 8_000;

export const LGPD_CONSENT_VERSION = '2026-12-14-v2';

export type ProviderId = 'gemini' | 'chrome-builtin';
export type SupportedLanguage = typeof SUPPORTED_LANGUAGE;

export type ColorVisionProfile =
  'default' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia';

export interface UnderlineTheme {
  readonly profile: ColorVisionProfile;
  readonly label: string;
  readonly description: string;
  readonly underlineColor: string;
  readonly underlineHaloColor?: string;
  readonly highlightBg: string;
  readonly highlightBorder: string;
  readonly badgeBg: string;
  readonly badgeText: string;
  readonly pattern: 'solid' | 'dashed';
}

export const COLOR_VISION_PROFILES: readonly ColorVisionProfile[] = [
  'default',
  'protanopia',
  'deuteranopia',
  'tritanopia',
  'achromatopsia',
];

export const COLOR_VISION_THEMES: Readonly<Record<ColorVisionProfile, UnderlineTheme>> = {
  default: {
    profile: 'default',
    label: 'Padrão (vermelho / marca-texto verde)',
    description:
      'Traço reto vermelho para erros e marca-texto verde suave temporário para trechos corrigidos.',
    underlineColor: '#ef4444',
    highlightBg: 'rgba(34, 197, 94, 0.28)',
    highlightBorder: '#16a34a',
    badgeBg: '#dc2626',
    badgeText: '#ffffff',
    pattern: 'solid',
  },
  protanopia: {
    profile: 'protanopia',
    label: 'Protanopia (azul / marca-texto âmbar)',
    description:
      'Para dificuldade com vermelho: traço reto azul vibrante para erros e marca-texto âmbar/dourado para correções.',
    underlineColor: '#3b82f6',
    highlightBg: 'rgba(245, 158, 11, 0.30)',
    highlightBorder: '#d97706',
    badgeBg: '#1d4ed8',
    badgeText: '#ffffff',
    pattern: 'solid',
  },
  deuteranopia: {
    profile: 'deuteranopia',
    label: 'Deuteranopia (azul ciano / marca-texto laranja)',
    description:
      'Para dificuldade entre verde e vermelho (Okabe-Ito): traço reto azul ciano para erros e marca-texto laranja para correções.',
    underlineColor: '#0ea5e9',
    highlightBg: 'rgba(249, 115, 22, 0.28)',
    highlightBorder: '#ea580c',
    badgeBg: '#0369a1',
    badgeText: '#ffffff',
    pattern: 'solid',
  },
  tritanopia: {
    profile: 'tritanopia',
    label: 'Tritanopia (magenta / marca-texto turquesa)',
    description:
      'Para dificuldade entre azul e amarelo: traço reto magenta para erros e marca-texto turquesa para correções.',
    underlineColor: '#ec4899',
    highlightBg: 'rgba(20, 184, 166, 0.28)',
    highlightBorder: '#0d9488',
    badgeBg: '#be185d',
    badgeText: '#ffffff',
    pattern: 'solid',
  },
  achromatopsia: {
    profile: 'achromatopsia',
    label: 'Acromatopsia / Alto contraste (tracejado / contorno sólido)',
    description:
      'Para visão monocromática: traço reto tracejado de alto contraste para erros e marcação sólida destacada para correções.',
    underlineColor: '#111827',
    underlineHaloColor: '#f8fafc',
    highlightBg: 'rgba(148, 163, 184, 0.34)',
    highlightBorder: '#64748b',
    badgeBg: '#111827',
    badgeText: '#ffffff',
    pattern: 'dashed',
  },
};
