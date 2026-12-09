import { logSafe } from '@/shared/logger';

export function registerBackgroundListeners(): void {
  chrome.runtime.onInstalled.addListener((details) => {
    logSafe('info', { event: `extension_installed_${details.reason}` });
  });

  chrome.action.onClicked.addListener(() => {
    void chrome.runtime.openOptionsPage();
  });
}
