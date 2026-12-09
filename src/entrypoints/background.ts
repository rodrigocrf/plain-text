import { defineBackground } from 'wxt/utils/define-background';
import { registerBackgroundListeners } from '@/background/index';

export default defineBackground({
  type: 'module',
  main() {
    registerBackgroundListeners();
  },
});
