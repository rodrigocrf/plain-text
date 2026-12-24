import { defineContentScript } from 'wxt/utils/define-content-script';
import { initializeContentScript } from '@/content/index';
import { installUiEventShield } from '@/content/ui/ui-event-shield';

export default defineContentScript({
  matches: ['https://*/*'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_start',
  world: 'ISOLATED',
  main(ctx) {
    const uninstallShield = installUiEventShield(window);
    let cleanupContent: (() => void) | null = null;
    let invalidated = false;

    const boot = (): void => {
      if (invalidated || cleanupContent !== null) {
        return;
      }
      cleanupContent = initializeContentScript();
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }

    ctx.onInvalidated(() => {
      invalidated = true;
      document.removeEventListener('DOMContentLoaded', boot);
      cleanupContent?.();
      cleanupContent = null;
      uninstallShield();
    });
  },
});
