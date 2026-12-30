import {
  COLOR_VISION_PROFILES,
  CORRECTION_SHORTCUT_IDS,
  DEFAULT_CORRECTION_SHORTCUT,
  DEFAULT_THEME_MODE,
  LGPD_CONSENT_VERSION,
  SUPPORTED_LANGUAGE,
  THEME_MODES,
  type ColorVisionProfile,
  type CorrectionShortcutId,
  type CustomShortcutBinding,
  type ProviderId,
  type SupportedLanguage,
  type ThemeMode,
} from '@/shared/constants';
import { parseCustomShortcutBinding } from '@/shared/shortcut';

export const STORAGE_KEYS = {
  settings: 'plainTextSettings',
  geminiApiKey: 'plainTextGeminiApiKey',
  geminiResolvedModel: 'plainTextGeminiResolvedModel',
  hasSeenOnboardingTooltip: 'hasSeenOnboardingTooltip',
  rateLimitTimestamps: 'plainTextRateLimitTimestamps',
  editorAutoSaveEnabled: 'plainTextEditorAutoSaveEnabled',
} as const;

export interface ProviderConsentRecord {
  readonly accepted: boolean;
  readonly consentVersion: string;
  readonly acceptedAt: string;
}

export interface ExtensionSettings {
  readonly activeProvider: ProviderId;
  readonly language: SupportedLanguage;
  readonly disabledDomains: readonly string[];
  readonly consents: Readonly<Partial<Record<ProviderId, ProviderConsentRecord>>>;
  readonly realtimeSpellcheckEnabled: boolean;
  readonly realtimeAiPreviewEnabled: boolean;
  readonly colorVisionProfile: ColorVisionProfile;
  readonly correctionShortcut: CorrectionShortcutId;
  readonly customCorrectionShortcut: CustomShortcutBinding | null;
  readonly themeMode: ThemeMode;
}

export interface PublicConfig {
  readonly activeProvider: ProviderId;
  readonly hasConsentForActiveProvider: boolean;
  readonly isDomainDisabled: boolean;
  readonly hasSeenOnboardingTooltip: boolean;
  readonly realtimeSpellcheckEnabled: boolean;
  readonly realtimeAiPreviewEnabled: boolean;
  readonly colorVisionProfile: ColorVisionProfile;
  readonly correctionShortcut: CorrectionShortcutId;
  readonly customCorrectionShortcut: CustomShortcutBinding | null;
  readonly themeMode: ThemeMode;
}

const VALID_PROVIDER_IDS = new Set<string>(['gemini', 'chrome-builtin']);
const VALID_COLOR_VISION_PROFILES = new Set<string>(COLOR_VISION_PROFILES);
const VALID_CORRECTION_SHORTCUTS = new Set<string>(CORRECTION_SHORTCUT_IDS);
const VALID_THEME_MODES = new Set<string>(THEME_MODES);
const HOSTNAME_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_DISABLED_DOMAINS = 200;
const MAX_API_KEY_LENGTH = 256;

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  activeProvider: 'gemini',
  language: SUPPORTED_LANGUAGE,
  disabledDomains: [],
  consents: {},
  realtimeSpellcheckEnabled: true,
  realtimeAiPreviewEnabled: true,
  colorVisionProfile: 'default',
  correctionShortcut: DEFAULT_CORRECTION_SHORTCUT,
  customCorrectionShortcut: null,
  themeMode: DEFAULT_THEME_MODE,
};

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && VALID_PROVIDER_IDS.has(value);
}

export function isColorVisionProfile(value: unknown): value is ColorVisionProfile {
  return typeof value === 'string' && VALID_COLOR_VISION_PROFILES.has(value);
}

export function isCorrectionShortcutId(value: unknown): value is CorrectionShortcutId {
  return typeof value === 'string' && VALID_CORRECTION_SHORTCUTS.has(value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && VALID_THEME_MODES.has(value);
}

export function normalizeHostname(raw: string): string | null {
  const trimmed = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^\.+|\.+$/g, '');

  if (trimmed === 'localhost') {
    return trimmed;
  }
  return HOSTNAME_PATTERN.test(trimmed) ? trimmed : null;
}

function parseConsentRecord(raw: unknown): ProviderConsentRecord | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { accepted, consentVersion, acceptedAt } = raw;
  if (
    typeof accepted !== 'boolean' ||
    typeof consentVersion !== 'string' ||
    consentVersion.trim().length === 0 ||
    typeof acceptedAt !== 'string' ||
    acceptedAt.trim().length === 0
  ) {
    return null;
  }
  return { accepted, consentVersion, acceptedAt };
}

function parseConsentsMap(
  raw: unknown
): Readonly<Partial<Record<ProviderId, ProviderConsentRecord>>> {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const parsed: Partial<Record<ProviderId, ProviderConsentRecord>> = {};
  for (const provider of ['gemini', 'chrome-builtin'] as const) {
    const record = parseConsentRecord(raw[provider]);
    if (record) {
      parsed[provider] = record;
    }
  }
  return parsed;
}

function parseDisabledDomains(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue;
    }
    const normalized = normalizeHostname(item);
    if (normalized) {
      unique.add(normalized);
      if (unique.size >= MAX_DISABLED_DOMAINS) {
        break;
      }
    }
  }
  return Array.from(unique);
}

export function parseExtensionSettings(raw: unknown): ExtensionSettings {
  if (!isPlainRecord(raw)) {
    return DEFAULT_EXTENSION_SETTINGS;
  }

  const activeProvider = isProviderId(raw['activeProvider'])
    ? raw['activeProvider']
    : DEFAULT_EXTENSION_SETTINGS.activeProvider;
  const language =
    raw['language'] === SUPPORTED_LANGUAGE
      ? SUPPORTED_LANGUAGE
      : DEFAULT_EXTENSION_SETTINGS.language;

  const realtimeSpellcheckEnabled =
    typeof raw['realtimeSpellcheckEnabled'] === 'boolean'
      ? raw['realtimeSpellcheckEnabled']
      : DEFAULT_EXTENSION_SETTINGS.realtimeSpellcheckEnabled;
  const realtimeAiPreviewEnabled =
    typeof raw['realtimeAiPreviewEnabled'] === 'boolean'
      ? raw['realtimeAiPreviewEnabled']
      : DEFAULT_EXTENSION_SETTINGS.realtimeAiPreviewEnabled;
  const colorVisionProfile = isColorVisionProfile(raw['colorVisionProfile'])
    ? raw['colorVisionProfile']
    : DEFAULT_EXTENSION_SETTINGS.colorVisionProfile;
  const correctionShortcut = isCorrectionShortcutId(raw['correctionShortcut'])
    ? raw['correctionShortcut']
    : DEFAULT_EXTENSION_SETTINGS.correctionShortcut;
  const customCorrectionShortcut = parseCustomShortcutBinding(raw['customCorrectionShortcut']);
  const themeMode = isThemeMode(raw['themeMode'])
    ? raw['themeMode']
    : DEFAULT_EXTENSION_SETTINGS.themeMode;

  return {
    activeProvider,
    language,
    disabledDomains: parseDisabledDomains(raw['disabledDomains']),
    consents: parseConsentsMap(raw['consents']),
    realtimeSpellcheckEnabled,
    realtimeAiPreviewEnabled,
    colorVisionProfile,
    correctionShortcut,
    customCorrectionShortcut,
    themeMode,
  };
}

export function parseApiKey(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_API_KEY_LENGTH) {
    return null;
  }
  return trimmed;
}

const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,79}$/i;

export function parseGeminiModelId(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return MODEL_ID_PATTERN.test(trimmed) ? trimmed : null;
}

export function hasActiveConsent(settings: ExtensionSettings, providerId: ProviderId): boolean {
  const record = settings.consents[providerId];
  return record !== undefined && record.accepted && record.consentVersion === LGPD_CONSENT_VERSION;
}

export function isHostnameDisabled(hostname: string, disabledDomains: readonly string[]): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (normalized.length === 0) {
    return false;
  }
  return disabledDomains.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`)
  );
}
