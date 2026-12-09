import {
  DEFAULT_EXTENSION_SETTINGS,
  parseApiKey,
  parseExtensionSettings,
  parseGeminiModelId,
  STORAGE_KEYS,
  type ExtensionSettings,
} from '@/shared/storage-schema';

export interface StorageService {
  getSettings(): Promise<ExtensionSettings>;
  saveSettings(settings: ExtensionSettings): Promise<void>;
  getGeminiApiKey(): Promise<string | null>;
  saveGeminiApiKey(apiKey: string): Promise<void>;
  clearGeminiApiKey(): Promise<void>;
  getGeminiModelId(): Promise<string | null>;
  saveGeminiModelId(modelId: string): Promise<void>;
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
    await chrome.storage.local.remove(STORAGE_KEYS.geminiResolvedModel);
  }

  public async clearGeminiApiKey(): Promise<void> {
    await chrome.storage.local.remove([
      STORAGE_KEYS.geminiApiKey,
      STORAGE_KEYS.geminiResolvedModel,
    ]);
  }

  public async getGeminiModelId(): Promise<string | null> {
    const raw = await chrome.storage.local.get(STORAGE_KEYS.geminiResolvedModel);
    return parseGeminiModelId(raw[STORAGE_KEYS.geminiResolvedModel]);
  }

  public async saveGeminiModelId(modelId: string): Promise<void> {
    const validated = parseGeminiModelId(modelId);
    if (!validated) {
      return;
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.geminiResolvedModel]: validated });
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
  initialGeminiKey: string | null = null,
  initialGeminiModelId: string | null = null
): StorageService {
  let settings = initialSettings;
  let geminiApiKey = initialGeminiKey;
  let geminiModelId = initialGeminiModelId;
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
      geminiModelId = null;
      return Promise.resolve();
    },
    clearGeminiApiKey: () => {
      geminiApiKey = null;
      geminiModelId = null;
      return Promise.resolve();
    },
    getGeminiModelId: () => Promise.resolve(geminiModelId),
    saveGeminiModelId: (modelId) => {
      geminiModelId = parseGeminiModelId(modelId);
      return Promise.resolve();
    },
    hasSeenOnboardingTooltip: () => Promise.resolve(tooltipSeen),
    markOnboardingTooltipSeen: () => {
      tooltipSeen = true;
      return Promise.resolve();
    },
  };
}
