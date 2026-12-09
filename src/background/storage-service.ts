import {
  DEFAULT_EXTENSION_SETTINGS,
  parseApiKey,
  parseExtensionSettings,
  STORAGE_KEYS,
  type ExtensionSettings,
} from '@/shared/storage-schema';

export interface StorageService {
  getSettings(): Promise<ExtensionSettings>;
  saveSettings(settings: ExtensionSettings): Promise<void>;
  getGeminiApiKey(): Promise<string | null>;
  saveGeminiApiKey(apiKey: string): Promise<void>;
  clearGeminiApiKey(): Promise<void>;
  hasSeenOnboardingTooltip(): Promise<boolean>;
  markOnboardingTooltipSeen(): Promise<void>;
}

export class ChromeStorageService implements StorageService {
  public async getSettings(): Promise<ExtensionSettings> {
    const raw = await chrome.storage.local.get(STORAGE_KEYS.settings);
    return parseExtensionSettings(raw[STORAGE_KEYS.settings]);
  }

  public async saveSettings(settings: ExtensionSettings): Promise<void> {
    const validated = parseExtensionSettings(settings);
    await chrome.storage.local.set({ [STORAGE_KEYS.settings]: validated });
  }

  public async getGeminiApiKey(): Promise<string | null> {
    const raw = await chrome.storage.local.get(STORAGE_KEYS.geminiApiKey);
    return parseApiKey(raw[STORAGE_KEYS.geminiApiKey]);
  }

  public async saveGeminiApiKey(apiKey: string): Promise<void> {
    const validated = parseApiKey(apiKey);
    if (!validated) {
      await this.clearGeminiApiKey();
      return;
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.geminiApiKey]: validated });
  }

  public async clearGeminiApiKey(): Promise<void> {
    await chrome.storage.local.remove(STORAGE_KEYS.geminiApiKey);
  }

  public async hasSeenOnboardingTooltip(): Promise<boolean> {
    const raw = await chrome.storage.local.get(STORAGE_KEYS.hasSeenOnboardingTooltip);
    return raw[STORAGE_KEYS.hasSeenOnboardingTooltip] === true;
  }

  public async markOnboardingTooltipSeen(): Promise<void> {
    await chrome.storage.local.set({ [STORAGE_KEYS.hasSeenOnboardingTooltip]: true });
  }
}

export function createInMemoryStorageService(
  initialSettings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS,
  initialGeminiKey: string | null = null
): StorageService {
  let settings = initialSettings;
  let geminiApiKey = initialGeminiKey;
  let tooltipSeen = false;

  return {
    getSettings: () => Promise.resolve(settings),
    saveSettings: (next) => {
      settings = parseExtensionSettings(next);
      return Promise.resolve();
    },
    getGeminiApiKey: () => Promise.resolve(geminiApiKey),
    saveGeminiApiKey: (key) => {
      geminiApiKey = parseApiKey(key);
      return Promise.resolve();
    },
    clearGeminiApiKey: () => {
      geminiApiKey = null;
      return Promise.resolve();
    },
    hasSeenOnboardingTooltip: () => Promise.resolve(tooltipSeen),
    markOnboardingTooltipSeen: () => {
      tooltipSeen = true;
      return Promise.resolve();
    },
  };
}
