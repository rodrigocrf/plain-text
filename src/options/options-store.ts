import { LGPD_CONSENT_VERSION, PROTOCOL_VERSION, type ProviderId } from '@/shared/constants';
import type { TestProviderConnectionRequest } from '@/shared/messages';
import {
  DEFAULT_EXTENSION_SETTINGS,
  isPlainRecord,
  normalizeHostname,
  parseApiKey,
  parseExtensionSettings,
  STORAGE_KEYS,
  type ExtensionSettings,
  type ProviderConsentRecord,
} from '@/shared/storage-schema';

export interface OptionsLoadedState {
  readonly settings: ExtensionSettings;
  readonly hasGeminiKey: boolean;
}

export type ConnectionTestResult =
  { readonly ok: true } | { readonly ok: false; readonly errorCode: string };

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

export function withFallbackEnabled(
  settings: ExtensionSettings,
  enabled: boolean
): ExtensionSettings {
  return { ...settings, enableLanguageToolFallback: enabled };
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
    return { ok: true };
  }
  const errorObj = raw['error'];
  if (isPlainRecord(errorObj) && typeof errorObj['code'] === 'string') {
    return { ok: false, errorCode: errorObj['code'] };
  }
  return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
}

export function createChromeOptionsStore(): OptionsStore {
  return {
    async loadState(): Promise<OptionsLoadedState> {
      const stored = await chrome.storage.local.get([
        STORAGE_KEYS.settings,
        STORAGE_KEYS.geminiApiKey,
      ]);
      const settings = parseExtensionSettings(stored[STORAGE_KEYS.settings]);
      const hasGeminiKey = parseApiKey(stored[STORAGE_KEYS.geminiApiKey]) !== null;
      return { settings, hasGeminiKey };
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
      return true;
    },
    async clearGeminiApiKey(): Promise<void> {
      await chrome.storage.local.remove(STORAGE_KEYS.geminiApiKey);
    },
    async testProviderConnection(providerId: ProviderId): Promise<ConnectionTestResult> {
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
    },
  };
}

export function createInMemoryOptionsStore(
  initialSettings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS,
  initialHasKey = false,
  testConnectionFn?: (providerId: ProviderId) => Promise<ConnectionTestResult>
): OptionsStore {
  let settings = initialSettings;
  let hasGeminiKey = initialHasKey;

  return {
    loadState: () => Promise.resolve({ settings, hasGeminiKey }),
    saveSettings: (next) => {
      settings = parseExtensionSettings(next);
      return Promise.resolve();
    },
    saveGeminiApiKey: (rawKey) => {
      const valid = parseApiKey(rawKey) !== null;
      if (valid) {
        hasGeminiKey = true;
      }
      return Promise.resolve(valid);
    },
    clearGeminiApiKey: () => {
      hasGeminiKey = false;
      return Promise.resolve();
    },
    testProviderConnection: (providerId) => {
      if (testConnectionFn) {
        return testConnectionFn(providerId);
      }
      return Promise.resolve({ ok: true });
    },
  };
}
