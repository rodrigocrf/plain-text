import { createRevisionError } from '@/core/errors/app-error';
import { EditorDraftStore } from '@/background/editor-draft-store';
import { routeRuntimeMessage, type MessageRouterDeps } from '@/background/message-router';
import { ChromeSessionRateLimitStore, SlidingWindowRateLimiter } from '@/background/rate-limiter';
import { RevisionService } from '@/background/revision-service';
import { SpellcheckService } from '@/background/spellcheck-service';
import { ChromeStorageService } from '@/background/storage-service';
import { logSafe } from '@/shared/logger';

async function openStandaloneEditorTab(handoffToken?: string): Promise<void> {
  const baseUrl = chrome.runtime.getURL('editor.html');
  const targetUrl = handoffToken
    ? `${baseUrl}?handoff=${encodeURIComponent(handoffToken)}`
    : baseUrl;
  await chrome.tabs.create({ url: targetUrl });
}

function createDefaultRouterDeps(): MessageRouterDeps {
  const storage = new ChromeStorageService();
  const rateLimiter = new SlidingWindowRateLimiter({
    store: new ChromeSessionRateLimitStore(),
  });
  const revisionService = new RevisionService({ storage, rateLimiter });
  const spellcheckService = new SpellcheckService({ storage });
  const editorDraftStore = new EditorDraftStore();

  return {
    runtimeId: chrome.runtime.id,
    allowLocalhostHttp: import.meta.env.MODE === 'e2e',
    storage,
    revisionService,
    spellcheckService,
    editorDraftStore,
    openOptionsPage: () => chrome.runtime.openOptionsPage(),
    openEditorPage: openStandaloneEditorTab,
  };
}

export function registerBackgroundListeners(): void {
  const deps = createDefaultRouterDeps();

  chrome.runtime.onInstalled.addListener((details) => {
    logSafe('info', { event: `extension_installed_${details.reason}` });
  });

  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }

    void routeRuntimeMessage(rawMsg, sender, deps)
      .then((response) => {
        if (response !== null) {
          sendResponse(response);
        }
      })
      .catch(() => {
        logSafe('error', { event: 'runtime_message_listener_failed' });
        sendResponse({
          ok: false,
          requestId: 'unknown',
          error: createRevisionError('PROVIDER_UNAVAILABLE', true),
        });
      });
    return true;
  });
}
