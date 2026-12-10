import { detectSensitiveContent } from '@/core/security/sensitive-content';
import { HunspellChecker, type SpellChecker } from '@/core/spellcheck/hunspell-checker';
import { findLocalWritingIssues } from '@/core/spellcheck/local-grammar-rules';
import type { StorageService } from '@/background/storage-service';
import { logSafe } from '@/shared/logger';
import type { SpellcheckWordSpan } from '@/shared/messages';
import { isHostnameDisabled } from '@/shared/storage-schema';

const AFF_ASSET_PATH = 'dictionaries/pt-BR.aff.gz';
const DIC_ASSET_PATH = 'dictionaries/pt-BR.dic.gz';

export interface SpellcheckServiceDeps {
  readonly storage: StorageService;
  readonly loadChecker?: () => Promise<SpellChecker>;
}

async function fetchAndDecompressAsset(assetPath: string): Promise<string> {
  const url = chrome.runtime.getURL(assetPath);
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Falha ao carregar dicionário local (${String(response.status)}).`);
  }
  const decompressedStream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(decompressedStream).text();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function loadBundledPtBrChecker(): Promise<SpellChecker> {
  const startedAt = Date.now();
  const [affText, dicText] = await Promise.all([
    fetchAndDecompressAsset(AFF_ASSET_PATH),
    fetchAndDecompressAsset(DIC_ASSET_PATH),
  ]);
  // Cede o event loop antes do parse para não atrasar mensagens REVISE_TEXT concorrentes
  await yieldToEventLoop();
  const checker = new HunspellChecker(affText, dicText);
  logSafe('info', {
    event: 'local_dictionary_loaded',
    latencyMs: Date.now() - startedAt,
  });
  return checker;
}

export class SpellcheckService {
  private readonly storage: StorageService;
  private readonly loadCheckerFn: () => Promise<SpellChecker>;
  private checkerPromise: Promise<SpellChecker> | null = null;

  constructor(deps: SpellcheckServiceDeps) {
    this.storage = deps.storage;
    this.loadCheckerFn = deps.loadChecker ?? loadBundledPtBrChecker;
  }

  private getOrInitChecker(): Promise<SpellChecker> {
    if (!this.checkerPromise) {
      this.checkerPromise = this.loadCheckerFn().catch((error: unknown) => {
        this.checkerPromise = null;
        throw error;
      });
    }
    return this.checkerPromise;
  }

  public async spellcheckText(params: {
    readonly text: string;
    readonly senderHostname: string;
  }): Promise<readonly SpellcheckWordSpan[]> {
    const settings = await this.storage.getSettings();
    if (
      !settings.realtimeSpellcheckEnabled ||
      isHostnameDisabled(params.senderHostname, settings.disabledDomains)
    ) {
      return [];
    }
    if (params.text.trim().length === 0) {
      return [];
    }
    if (!detectSensitiveContent(params.text).safe) {
      return [];
    }

    const checker = await this.getOrInitChecker();
    return findLocalWritingIssues(params.text, checker);
  }
}
