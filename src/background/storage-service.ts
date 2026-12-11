import {
  DEFAULT_EXTENSION_SETTINGS,
  parseApiKey,
  parseExtensionSettings,
  parseGeminiModelId,
  STORAGE_KEYS,
  type ExtensionSettings,
} from '@/shared/storage-schema';

const ALL_LOCAL_STORAGE_KEYS = [
  STORAGE_KEYS.settings,
  STORAGE_KEYS.geminiApiKey,
  STORAGE_KEYS.geminiResolvedModel,
  STORAGE_KEYS.hasSeenOnboardingTooltip,
] as const;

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
  warmup?(): Promise<void>;
}

function getStorageOnChanged(): typeof chrome.storage.onChanged | null {
  const maybeChrome: unknown = Reflect.get(globalThis, 'chrome');
  if (typeof maybeChrome !== 'object' || maybeChrome === null) {
    return null;
  }
  const maybeStorage: unknown = Reflect.get(maybeChrome, 'storage');
  if (typeof maybeStorage !== 'object' || maybeStorage === null) {
    return null;
  }
  const maybeChanged: unknown = Reflect.get(maybeStorage, 'onChanged');
  if (
    typeof maybeChanged !== 'object' ||
    maybeChanged === null ||
    typeof Reflect.get(maybeChanged, 'addListener') !== 'function'
  ) {
    return null;
  }
  return chrome.storage.onChanged;
}

export class ChromeStorageService implements StorageService {
  private settingsCache: ExtensionSettings | undefined;
  private geminiApiKeyCache: string | null | undefined;
  private geminiModelIdCache: string | null | undefined;
  private tooltipSeenCache: boolean | undefined;
  private warmupPromise: Promise<void> | null = null;

  constructor() {
    getStorageOnChanged()?.addListener(this.handleStorageChanged);
  }

  private readonly handleStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ): void => {
    if (areaName !== 'local') {
      return;
    }
    if (STORAGE_KEYS.settings in changes) {
      this.settingsCache = undefined;
    }
    if (STORAGE_KEYS.geminiApiKey in changes) {
      this.geminiApiKeyCache = undefined;
    }
    if (STORAGE_KEYS.geminiResolvedModel in changes) {
      this.geminiModelIdCache = undefined;
    }
    if (STORAGE_KEYS.hasSeenOnboardingTooltip in changes) {
      this.tooltipSeenCache = undefined;
    }
  };

  public dispose(): void {
    getStorageOnChanged()?.removeListener(this.handleStorageChanged);
  }

  public warmup(): Promise<void> {
    const allCached =
      this.settingsCache !== undefined &&
      this.geminiApiKeyCache !== undefined &&
      this.geminiModelIdCache !== undefined &&
      this.tooltipSeenCache !== undefined;
    if (allCached) {
      return Promise.resolve();
    }
    if (this.warmupPromise) {
      return this.warmupPromise;
    }
    this.warmupPromise = chrome.storage.local
      .get([...ALL_LOCAL_STORAGE_KEYS])
      .then((raw) => {
        if (this.settingsCache === undefined) {
          this.settingsCache = parseExtensionSettings(raw[STORAGE_KEYS.settings]);
        }
        if (this.geminiApiKeyCache === undefined) {
          this.geminiApiKeyCache = parseApiKey(raw[STORAGE_KEYS.geminiApiKey]);
        }
        if (this.geminiModelIdCache === undefined) {
          this.geminiModelIdCache = parseGeminiModelId(raw[STORAGE_KEYS.geminiResolvedModel]);
        }
        if (this.tooltipSeenCache === undefined) {
          this.tooltipSeenCache = raw[STORAGE_KEYS.hasSeenOnboardingTooltip] === true;
        }
      })
      .finally(() => {
        this.warmupPromise = null;
      });
    return this.warmupPromise;
  }

  public async getSettings(): Promise<ExtensionSettings> {
    if (this.settingsCache !== undefined) {
      return this.settingsCache;
    }
    const raw = await chrome.storage.local.get(STORAGE_KEYS.settings);
    const parsed = parseExtensionSettings(raw[STORAGE_KEYS.settings]);
    this.settingsCache = parsed;
    return parsed;
  }

  public async saveSettings(settings: ExtensionSettings): Promise<void> {
    const validated = parseExtensionSettings(settings);
    this.settingsCache = validated;
    await chrome.storage.local.set({ [STORAGE_KEYS.settings]: validated });
  }

  public async getGeminiApiKey(): Promise<string | null> {
    if (this.geminiApiKeyCache !== undefined) {
      return this.geminiApiKeyCache;
    }
    const raw = await chrome.storage.local.get(STORAGE_KEYS.geminiApiKey);
    const parsed = parseApiKey(raw[STORAGE_KEYS.geminiApiKey]);
    this.geminiApiKeyCache = parsed;
    return parsed;
  }

  public async saveGeminiApiKey(apiKey: string): Promise<void> {
    const validated = parseApiKey(apiKey);
    if (!validated) {
      await this.clearGeminiApiKey();
      return;
    }
    this.geminiApiKeyCache = validated;
    this.geminiModelIdCache = null;
    await chrome.storage.local.set({ [STORAGE_KEYS.geminiApiKey]: validated });
    await chrome.storage.local.remove(STORAGE_KEYS.geminiResolvedModel);
  }

  public async clearGeminiApiKey(): Promise<void> {
    this.geminiApiKeyCache = null;
    this.geminiModelIdCache = null;
    await chrome.storage.local.remove([
      STORAGE_KEYS.geminiApiKey,
      STORAGE_KEYS.geminiResolvedModel,
    ]);
  }

  public async getGeminiModelId(): Promise<string | null> {
    if (this.geminiModelIdCache !== undefined) {
      return this.geminiModelIdCache;
    }
    const raw = await chrome.storage.local.get(STORAGE_KEYS.geminiResolvedModel);
    const parsed = parseGeminiModelId(raw[STORAGE_KEYS.geminiResolvedModel]);
    this.geminiModelIdCache = parsed;
    return parsed;
  }

  public async saveGeminiModelId(modelId: string): Promise<void> {
    const validated = parseGeminiModelId(modelId);
    if (!validated) {
      return;
    }
    this.geminiModelIdCache = validated;
    await chrome.storage.local.set({ [STORAGE_KEYS.geminiResolvedModel]: validated });
  }

  public async hasSeenOnboardingTooltip(): Promise<boolean> {
    if (this.tooltipSeenCache !== undefined) {
      return this.tooltipSeenCache;
    }
    const raw = await chrome.storage.local.get(STORAGE_KEYS.hasSeenOnboardingTooltip);
    const seen = raw[STORAGE_KEYS.hasSeenOnboardingTooltip] === true;
    this.tooltipSeenCache = seen;
    return seen;
  }

  public async markOnboardingTooltipSeen(): Promise<void> {
    this.tooltipSeenCache = true;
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
