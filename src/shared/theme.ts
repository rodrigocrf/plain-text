import type { ThemeMode } from '@/shared/constants';

export type ResolvedTheme = 'light' | 'dark';

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export function resolveEffectiveTheme(mode: ThemeMode, win?: Window | null): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  const targetWin = win ?? (typeof window !== 'undefined' ? window : null);
  if (targetWin && typeof targetWin.matchMedia === 'function') {
    return targetWin.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyThemeToElement(
  element: HTMLElement,
  mode: ThemeMode,
  win?: Window | null
): ResolvedTheme {
  const resolved = resolveEffectiveTheme(mode, win);
  element.setAttribute('data-theme', resolved);
  element.setAttribute('data-theme-mode', mode);
  return resolved;
}

export function getNextToggledThemeMode(currentResolved: ResolvedTheme): ResolvedTheme {
  return currentResolved === 'dark' ? 'light' : 'dark';
}

export function watchSystemThemeChange(
  win: Window | null | undefined,
  onChange: () => void
): () => void {
  if (!win || typeof win.matchMedia !== 'function') {
    return () => {};
  }
  const mq = win.matchMedia(DARK_MEDIA_QUERY);
  const handler = (): void => {
    onChange();
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', handler);
    return () => {
      mq.removeEventListener('change', handler);
    };
  }
  return () => {};
}
