import {
  DEFAULT_CORRECTION_SHORTCUT,
  LGPD_CONSENT_VERSION,
  PROTOCOL_VERSION,
  type ColorVisionProfile,
  type CorrectionShortcutId,
  type CustomShortcutBinding,
  type ProviderId,
  type ThemeMode,
} from '@/shared/constants';
import type { TestProviderConnectionRequest } from '@/shared/messages';
import {
  DEFAULT_EXTENSION_SETTINGS,
  isPlainRecord,
  normalizeHostname,
  parseApiKey,
  parseExtensionSettings,
  parseGeminiModelId,
  STORAGE_KEYS,
  type ExtensionSettings,
  type ProviderConsentRecord,
} from '@/shared/storage-schema';

export interface OptionsLoadedState {
  readonly settings: ExtensionSettings;
  readonly hasGeminiKey: boolean;
  readonly resolvedGeminiModel: string | null;
}

export type ConnectionTestResult =
  | { readonly ok: true; readonly modelId?: string }
  | { readonly ok: false; readonly errorCode: string };

export interface OptionsStore {
  loadState(): Promise<OptionsLoadedState>;
  saveSettings(settings: ExtensionSettings): Promise<void>;
  saveGeminiApiKey(rawKey: string): Promise<boolean>;
  clearGeminiApiKey(): Promise<void>;
  testProviderConnection(providerId: ProviderId): Promise<ConnectionTestResult>;
}

export function withActiveProvider(
  settings: ExtensionSettings,
  providerId: ProviderId
): ExtensionSettings {
  if (providerId === 'chrome-builtin') {
    return settings;
  }
  return { ...settings, activeProvider: providerId };
}

export function withRealtimeSpellcheck(
  settings: ExtensionSettings,
  enabled: boolean
): ExtensionSettings {
  return { ...settings, realtimeSpellcheckEnabled: enabled };
}

export function withRealtimeAiPreview(
  settings: ExtensionSettings,
  enabled: boolean
): ExtensionSettings {
  return { ...settings, realtimeAiPreviewEnabled: enabled };
}

export function withColorVisionProfile(
  settings: ExtensionSettings,
  profile: ColorVisionProfile
): ExtensionSettings {
  return { ...settings, colorVisionProfile: profile };
}

export function withThemeMode(
  settings: ExtensionSettings,
  themeMode: ThemeMode
): ExtensionSettings {
  return { ...settings, themeMode };
}

export function withCorrectionShortcut(
  settings: ExtensionSettings,
  shortcut: CorrectionShortcutId
): ExtensionSettings {
  return { ...settings, correctionShortcut: shortcut };
}

export function withCustomCorrectionShortcut(
  settings: ExtensionSettings,
  binding: CustomShortcutBinding | null
): ExtensionSettings {
  if (binding) {
    return {
      ...settings,
      correctionShortcut: 'custom',
      customCorrectionShortcut: binding,
    };
  }
  const fallbackShortcut =
    settings.correctionShortcut === 'custom'
      ? DEFAULT_CORRECTION_SHORTCUT
      : settings.correctionShortcut;
  return {
    ...settings,
    correctionShortcut: fallbackShortcut,
    customCorrectionShortcut: null,
  };
}

export function withGrantedConsent(
  settings: ExtensionSettings,
  providerId: ProviderId,
  acceptedAt = new Date().toISOString()
): ExtensionSettings {
  const record: ProviderConsentRecord = {
    accepted: true,
    consentVersion: LGPD_CONSENT_VERSION,
    acceptedAt,
  };
  return {
    ...settings,
    consents: {
      ...settings.consents,
      [providerId]: record,
    },
  };
}

export function withRevokedConsent(
  settings: ExtensionSettings,
  providerId: ProviderId
): ExtensionSettings {
  const nextConsents: Partial<Record<ProviderId, ProviderConsentRecord>> = {
    ...settings.consents,
  };
  Reflect.deleteProperty(nextConsents, providerId);
  return {
    ...settings,
    consents: nextConsents,
  };
}

export function addDisabledDomain(
  settings: ExtensionSettings,
  rawDomain: string
): {
  readonly settings: ExtensionSettings;
  readonly added: string | null;
  readonly error?: string;
} {
  const normalized = normalizeHostname(rawDomain);
  if (!normalized) {
    return {
      settings,
      added: null,
      error: 'Informe um domínio válido (ex.: banco.exemplo.com.br).',
    };
  }
  if (settings.disabledDomains.includes(normalized)) {
    return {
      settings,
      added: null,
      error: 'Este domínio já está na lista de sites desativados.',
    };
  }
  return {
    settings: {
      ...settings,
      disabledDomains: [...settings.disabledDomains, normalized],
    },
    added: normalized,
  };
}

export function removeDisabledDomain(
  settings: ExtensionSettings,
  domain: string
): ExtensionSettings {
  return {
    ...settings,
    disabledDomains: settings.disabledDomains.filter((item) => item !== domain),
  };
}

function parseConnectionResponse(raw: unknown): ConnectionTestResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
  }
  if (raw['ok'] === true) {
    const modelId = parseGeminiModelId(raw['modelId']);
    return modelId ? { ok: true, modelId } : { ok: true };
  }
  const errorObj = raw['error'];
  if (isPlainRecord(errorObj) && typeof errorObj['code'] === 'string') {
    return { ok: false, errorCode: errorObj['code'] };
  }
  return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
}

async function sendConnectionTestMessage(providerId: ProviderId): Promise<ConnectionTestResult> {
  const request: TestProviderConnectionRequest = {
    type: 'TEST_PROVIDER_CONNECTION',
    protocolVersion: PROTOCOL_VERSION,
    requestId: crypto.randomUUID(),
    providerId,
  };
  try {
    const raw: unknown = await chrome.runtime.sendMessage(request);
    return parseConnectionResponse(raw);
  } catch {
    return { ok: false, errorCode: 'NETWORK_ERROR' };
  }
}

export function createChromeOptionsStore(): OptionsStore {
  return {
    async loadState(): Promise<OptionsLoadedState> {
      const stored = await chrome.storage.local.get([
        STORAGE_KEYS.settings,
        STORAGE_KEYS.geminiApiKey,
        STORAGE_KEYS.geminiResolvedModel,
      ]);
      const settings = parseExtensionSettings(stored[STORAGE_KEYS.settings]);
      const hasGeminiKey = parseApiKey(stored[STORAGE_KEYS.geminiApiKey]) !== null;
      const resolvedGeminiModel = parseGeminiModelId(stored[STORAGE_KEYS.geminiResolvedModel]);
      return { settings, hasGeminiKey, resolvedGeminiModel };
    },
    async saveSettings(settings: ExtensionSettings): Promise<void> {
      const validated = parseExtensionSettings(settings);
      await chrome.storage.local.set({ [STORAGE_KEYS.settings]: validated });
    },
    async saveGeminiApiKey(rawKey: string): Promise<boolean> {
      const validated = parseApiKey(rawKey);
      if (!validated) {
        return false;
      }
      await chrome.storage.local.set({ [STORAGE_KEYS.geminiApiKey]: validated });
      await chrome.storage.local.remove(STORAGE_KEYS.geminiResolvedModel);
      return true;
    },
    async clearGeminiApiKey(): Promise<void> {
      await chrome.storage.local.remove([
        STORAGE_KEYS.geminiApiKey,
        STORAGE_KEYS.geminiResolvedModel,
      ]);
    },
    testProviderConnection: sendConnectionTestMessage,
  };
}

export function createInMemoryOptionsStore(
  initialSettings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS,
  initialHasKey = false,
  testConnectionFn?: (providerId: ProviderId) => Promise<ConnectionTestResult>
): OptionsStore {
  let settings = initialSettings;
  let hasGeminiKey = initialHasKey;
  let resolvedGeminiModel: string | null = null;

  return {
    loadState: () => Promise.resolve({ settings, hasGeminiKey, resolvedGeminiModel }),
    saveSettings: (next) => {
      settings = parseExtensionSettings(next);
      return Promise.resolve();
    },
    saveGeminiApiKey: (rawKey) => {
      const valid = parseApiKey(rawKey) !== null;
      if (valid) {
        hasGeminiKey = true;
        resolvedGeminiModel = null;
      }
      return Promise.resolve(valid);
    },
    clearGeminiApiKey: () => {
      hasGeminiKey = false;
      resolvedGeminiModel = null;
      return Promise.resolve();
    },
    testProviderConnection: async (providerId) => {
      const res = testConnectionFn
        ? await testConnectionFn(providerId)
        : { ok: true as const, modelId: 'gemini-3.5-flash-lite' };
      if (res.ok && res.modelId) {
        resolvedGeminiModel = res.modelId;
      }
      return res;
    },
  };
}
