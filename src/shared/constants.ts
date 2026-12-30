export const PROTOCOL_VERSION = 1 as const;

export const SUPPORTED_LANGUAGE = 'pt-BR' as const;

export const MAX_TEXT_LENGTH_CHARS = 10_000;
export const CHUNK_TARGET_CHARS = 1_400;
export const EDITOR_REVISION_BATCH_CHARS = 5_600;
export const EDITOR_AI_PREVIEW_MAX_CHARS = 10_000;
export const MAX_EDITOR_HANDOFF_CHARS = 50_000;
export const EDITOR_HANDOFF_TTL_MS = 30_000;
export const MAX_REQUEST_ID_LENGTH = 64;

export const REQUEST_TIMEOUT_MS = 20_000;
export const REALTIME_AI_PREVIEW_TIMEOUT_MS = 18_000;
export const RETRY_BASE_DELAY_MS = 600;
export const MAX_RETRY_ATTEMPTS = 2;
export const REALTIME_AI_PREVIEW_MAX_RETRIES = 1;

export const RATE_LIMIT_MAX_REQUESTS = 15;
export const PREVIEW_RATE_LIMIT_MAX_REQUESTS = 10;
export const RATE_LIMIT_WINDOW_MS = 60_000;

export const DOUBLE_CLICK_DEBOUNCE_MS = 300;
export const SINGLE_CLICK_PREVIEW_DELAY_MS = 220;
export const HOVER_CARD_HIDE_DELAY_MS = 140;
export const MAX_ISSUE_DESCRIPTION_CHARS = 220;
export const MAX_ISSUE_SUGGESTION_CHARS = 120;
export const REALTIME_SPELLCHECK_DEBOUNCE_MS = 220;
export const REALTIME_AI_PREVIEW_DEBOUNCE_MS = 900;
export const REALTIME_AI_PREVIEW_SENTENCE_END_DEBOUNCE_MS = 450;
export const REALTIME_AI_PREVIEW_FOCUS_DELAY_MS = 250;
export const REALTIME_AI_PREVIEW_MIN_CHARS = 4;
export const PREVIEW_ERROR_BACKOFF_MS = 15_000;
export const PREVIEW_TRANSIENT_BACKOFF_MS = 4_000;
export const PREVIEW_MAX_AUTO_RETRY_DELAY_MS = 65_000;
export const WARMUP_THROTTLE_MS = 20_000;
export const SUMMARY_CARD_KEEPALIVE_INTERVAL_MS = 20_000;
export const CORRECTION_HIGHLIGHT_DURATION_MS = 4_500;
export const UNDO_TOAST_DURATION_MS = 8_000;
export const SHORTCUT_HINT_DURATION_MS = 2_800;
export const SHORTCUT_HINT_FADE_MS = 220;
export const MOUSE_SUPPRESSION_WINDOW_MS = 400;

export const LGPD_CONSENT_VERSION = '2026-12-14-v2';

export type ProviderId = 'gemini' | 'chrome-builtin';
export type SupportedLanguage = typeof SUPPORTED_LANGUAGE;

export type ThemeMode = 'system' | 'light' | 'dark';

export const DEFAULT_THEME_MODE: ThemeMode = 'system';

export const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

export const THEME_MODE_LABELS: Readonly<Record<ThemeMode, string>> = {
  system: 'Automático (sistema)',
  light: 'Modo claro',
  dark: 'Modo escuro',
};

export type CorrectionShortcutId =
  | 'Tab'
  | 'F2'
  | 'F8'
  | 'Alt+Enter'
  | 'Ctrl+Shift+Space'
  | 'Ctrl+Shift+Enter'
  | 'Alt+Shift+R'
  | 'custom'
  | 'disabled';

export interface CustomKeyboardShortcut {
  readonly kind: 'keyboard';
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

export interface CustomMouseShortcut {
  readonly kind: 'mouse';
  readonly button: number;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

export type CustomShortcutBinding = CustomKeyboardShortcut | CustomMouseShortcut;

export const DEFAULT_CORRECTION_SHORTCUT: CorrectionShortcutId = 'Tab';

export const CORRECTION_SHORTCUT_IDS: readonly CorrectionShortcutId[] = [
  'Tab',
  'F2',
  'F8',
  'Alt+Enter',
  'Ctrl+Shift+Space',
  'Ctrl+Shift+Enter',
  'Alt+Shift+R',
  'custom',
  'disabled',
];

export interface CorrectionShortcutSpec {
  readonly id: CorrectionShortcutId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const CORRECTION_SHORTCUT_SPECS: Readonly<
  Record<CorrectionShortcutId, CorrectionShortcutSpec>
> = {
  Tab: {
    id: 'Tab',
    label: 'Tab (padrão)',
    shortLabel: 'Tab',
    description:
      'Pressione Tab no campo com texto para corrigir. Em campos vazios ou já sem erros, o Tab continua avançando para o próximo campo (Shift+Tab permanece inalterado).',
  },
  F2: {
    id: 'F2',
    label: 'F2',
    shortLabel: 'F2',
    description:
      'Tecla única dedicada para acionar a correção sem interferir na navegação por Tab em formulários.',
  },
  F8: {
    id: 'F8',
    label: 'F8',
    shortLabel: 'F8',
    description:
      'Tecla de função dedicada para revisão rápida, sem conflito com F7 (navegação por cursor).',
  },
  'Alt+Enter': {
    id: 'Alt+Enter',
    label: 'Alt + Enter',
    shortLabel: 'Alt+Enter',
    description:
      'Atalho confortável mantendo as mãos na posição de digitação, sem enviar formulários nem mensagens.',
  },
  'Ctrl+Shift+Space': {
    id: 'Ctrl+Shift+Space',
    label: 'Ctrl + Shift + Espaço',
    shortLabel: 'Ctrl+Shift+Espaço',
    description:
      'Combinação segura que evita conflitos com teclas de edição e atalhos do navegador.',
  },
  'Ctrl+Shift+Enter': {
    id: 'Ctrl+Shift+Enter',
    label: 'Ctrl + Shift + Enter',
    shortLabel: 'Ctrl+Shift+Enter',
    description: 'Combinação para revisar mantendo o comportamento padrão de Enter e Shift+Enter.',
  },
  'Alt+Shift+R': {
    id: 'Alt+Shift+R',
    label: 'Alt + Shift + R',
    shortLabel: 'Alt+Shift+R',
    description:
      'Atalho mnemônico (Revisar), compatível com teclados ABNT2 (sem conflito com AltGr).',
  },
  custom: {
    id: 'custom',
    label: 'Personalizado (qualquer tecla ou botão do mouse)',
    shortLabel: '',
    description:
      'Use o gravador abaixo para definir qualquer tecla, combinação do teclado ou botão do mouse reconhecido pelo sistema operacional.',
  },
  disabled: {
    id: 'disabled',
    label: 'Desativado (somente 2 cliques no ícone)',
    shortLabel: '',
    description:
      'Desativa o atalho de teclado e mantém a correção exclusivamente pelos 2 cliques no ícone flutuante.',
  },
};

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
  readonly cleanBadgeBg: string;
  readonly cleanBadgeText: string;
  readonly cleanSurfaceBg: string;
  readonly cleanBorder: string;
  readonly cleanIconColor: string;
  readonly cleanRing: string;
  readonly checkingColor: string;
  readonly checkingSurfaceBg: string;
  readonly checkingBorder: string;
  readonly checkingRing: string;
  readonly checkingBadgeBg: string;
  readonly checkingBadgeText: string;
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
    cleanBadgeBg: '#15803d',
    cleanBadgeText: '#ffffff',
    cleanSurfaceBg: '#ecfdf5',
    cleanBorder: '#16a34a',
    cleanIconColor: '#15803d',
    cleanRing: 'rgba(22, 163, 74, 0.22)',
    checkingColor: '#0369a1',
    checkingSurfaceBg: '#f0f9ff',
    checkingBorder: '#0284c7',
    checkingRing: 'rgba(2, 132, 199, 0.30)',
    checkingBadgeBg: '#0369a1',
    checkingBadgeText: '#ffffff',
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
    cleanBadgeBg: '#b45309',
    cleanBadgeText: '#ffffff',
    cleanSurfaceBg: '#fffbeb',
    cleanBorder: '#d97706',
    cleanIconColor: '#b45309',
    cleanRing: 'rgba(217, 119, 6, 0.24)',
    checkingColor: '#0f766e',
    checkingSurfaceBg: '#f0fdfa',
    checkingBorder: '#0d9488',
    checkingRing: 'rgba(13, 148, 136, 0.30)',
    checkingBadgeBg: '#0f766e',
    checkingBadgeText: '#ffffff',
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
    cleanBadgeBg: '#c2410c',
    cleanBadgeText: '#ffffff',
    cleanSurfaceBg: '#fff7ed',
    cleanBorder: '#ea580c',
    cleanIconColor: '#c2410c',
    cleanRing: 'rgba(234, 88, 12, 0.24)',
    checkingColor: '#6d28d9',
    checkingSurfaceBg: '#f5f3ff',
    checkingBorder: '#7c3aed',
    checkingRing: 'rgba(124, 58, 237, 0.28)',
    checkingBadgeBg: '#6d28d9',
    checkingBadgeText: '#ffffff',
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
    cleanBadgeBg: '#0f766e',
    cleanBadgeText: '#ffffff',
    cleanSurfaceBg: '#f0fdfa',
    cleanBorder: '#0d9488',
    cleanIconColor: '#0f766e',
    cleanRing: 'rgba(13, 148, 136, 0.24)',
    checkingColor: '#334155',
    checkingSurfaceBg: '#f1f5f9',
    checkingBorder: '#475569',
    checkingRing: 'rgba(71, 85, 105, 0.28)',
    checkingBadgeBg: '#334155',
    checkingBadgeText: '#ffffff',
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
    cleanBadgeBg: '#111827',
    cleanBadgeText: '#ffffff',
    cleanSurfaceBg: '#f1f5f9',
    cleanBorder: '#111827',
    cleanIconColor: '#111827',
    cleanRing: 'rgba(17, 24, 39, 0.22)',
    checkingColor: '#111827',
    checkingSurfaceBg: '#e2e8f0',
    checkingBorder: '#111827',
    checkingRing: 'rgba(17, 24, 39, 0.28)',
    checkingBadgeBg: '#334155',
    checkingBadgeText: '#ffffff',
    pattern: 'dashed',
  },
};
