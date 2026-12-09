import { defineContentScript } from 'wxt/utils/define-content-script';
import { initializeContentScript } from '@/content/index';

export default defineContentScript({
  matches: ['https://*/*'],
  runAt: 'document_idle',
  world: 'ISOLATED',
  main(ctx) {
    const cleanup = initializeContentScript();
    ctx.onInvalidated(cleanup);
  },
});
