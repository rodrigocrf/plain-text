import { describe, expect, it } from 'vitest';
import { DEFAULT_CORRECTION_SHORTCUT } from '@/shared/constants';
import {
  captureCustomKeyboardShortcut,
  captureCustomMouseShortcut,
  formatCustomShortcutLabel,
  formatShortcutHint,
  isMouseShortcutActive,
  isTabShortcutActive,
  matchesCorrectionShortcut,
  matchesMouseCorrectionShortcut,
  parseCustomShortcutBinding,
  type KeyboardShortcutEventLike,
  type MouseShortcutEventLike,
} from '@/shared/shortcut';
import {
  DEFAULT_EXTENSION_SETTINGS,
  isCorrectionShortcutId,
  parseExtensionSettings,
} from '@/shared/storage-schema';

function makeKeyEvent(
  overrides: Partial<KeyboardShortcutEventLike> & { readonly key: string }
): KeyboardShortcutEventLike {
  return {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    ...overrides,
  };
}

function makeMouseEvent(
  overrides: Partial<MouseShortcutEventLike> & { readonly button: number }
): MouseShortcutEventLike {
  return {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...overrides,
  };
}

describe('shortcut matcher e validação de configuração', () => {
  it('define Tab como padrão e valida/fallback corretamente em parseExtensionSettings', () => {
    expect(DEFAULT_CORRECTION_SHORTCUT).toBe('Tab');
    expect(DEFAULT_EXTENSION_SETTINGS.correctionShortcut).toBe('Tab');
    expect(DEFAULT_EXTENSION_SETTINGS.customCorrectionShortcut).toBeNull();
    expect(isCorrectionShortcutId('Tab')).toBe(true);
    expect(isCorrectionShortcutId('Alt+Enter')).toBe(true);
    expect(isCorrectionShortcutId('custom')).toBe(true);
    expect(isCorrectionShortcutId('disabled')).toBe(true);
    expect(isCorrectionShortcutId('Ctrl+W')).toBe(false);

    expect(parseExtensionSettings({}).correctionShortcut).toBe('Tab');
    expect(parseExtensionSettings({ correctionShortcut: 'F2' }).correctionShortcut).toBe('F2');
    expect(parseExtensionSettings({ correctionShortcut: 'invalid-key' }).correctionShortcut).toBe(
      'Tab'
    );

    const parsedMouse = parseExtensionSettings({
      correctionShortcut: 'custom',
      customCorrectionShortcut: {
        kind: 'mouse',
        button: 3,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      },
    });
    expect(parsedMouse.correctionShortcut).toBe('custom');
    expect(parsedMouse.customCorrectionShortcut).toEqual({
      kind: 'mouse',
      button: 3,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    });

    // Atalhos inseguros (clique esquerdo simples / letra pura) são descartados na desserialização
    expect(
      parseCustomShortcutBinding({
        kind: 'mouse',
        button: 0,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      })
    ).toBeNull();
    expect(
      parseCustomShortcutBinding({
        kind: 'keyboard',
        key: 'a',
        code: 'KeyA',
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      })
    ).toBeNull();
  });

  it('reconhece apenas a tecla exata configurada sem conflitar com modificadores ou composição IME', () => {
    // Tab (padrão)
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Tab' }), 'Tab')).toBe(true);
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Tab', shiftKey: true }), 'Tab')).toBe(
      false
    );
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Tab', ctrlKey: true }), 'Tab')).toBe(
      false
    );
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Tab', altKey: true }), 'Tab')).toBe(
      false
    );
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Tab', isComposing: true }), 'Tab')).toBe(
      false
    );

    // Teclas de função dedicadas
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'F2' }), 'F2')).toBe(true);
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'F2', ctrlKey: true }), 'F2')).toBe(false);
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'F8' }), 'F8')).toBe(true);

    // Alt+Enter
    expect(
      matchesCorrectionShortcut(makeKeyEvent({ key: 'Enter', altKey: true }), 'Alt+Enter')
    ).toBe(true);
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Enter' }), 'Alt+Enter')).toBe(false);
    expect(
      matchesCorrectionShortcut(
        makeKeyEvent({ key: 'Enter', altKey: true, ctrlKey: true }),
        'Alt+Enter'
      )
    ).toBe(false);

    // Ctrl+Shift+Space e Ctrl+Shift+Enter
    expect(
      matchesCorrectionShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }),
        'Ctrl+Shift+Space'
      )
    ).toBe(true);
    expect(
      matchesCorrectionShortcut(
        makeKeyEvent({ key: 'Enter', ctrlKey: true, shiftKey: true }),
        'Ctrl+Shift+Enter'
      )
    ).toBe(true);

    // Alt+Shift+R (inclusive quando macOS produz caractere especial em event.key mantendo code: 'KeyR')
    expect(
      matchesCorrectionShortcut(
        makeKeyEvent({ key: 'R', code: 'KeyR', altKey: true, shiftKey: true }),
        'Alt+Shift+R'
      )
    ).toBe(true);
    expect(
      matchesCorrectionShortcut(
        makeKeyEvent({ key: '‰', code: 'KeyR', altKey: true, shiftKey: true }),
        'Alt+Shift+R'
      )
    ).toBe(true);
    expect(
      matchesCorrectionShortcut(
        makeKeyEvent({ key: 'r', code: 'KeyR', ctrlKey: true, altKey: true }),
        'Alt+Shift+R'
      )
    ).toBe(false);

    // Desativado nunca casa
    expect(matchesCorrectionShortcut(makeKeyEvent({ key: 'Tab' }), 'disabled')).toBe(false);
    expect(formatShortcutHint('Tab')).toBe('Tab');
    expect(formatShortcutHint('Alt+Enter')).toBe('Alt+Enter');
    expect(formatShortcutHint('disabled')).toBeNull();
  });

  it('captura e casa atalhos personalizados de teclado (ex.: Insert, F4, Ctrl+K) e mouse (ex.: botão do meio, Mouse 4/5/7)', () => {
    expect(captureCustomKeyboardShortcut(makeKeyEvent({ key: 'Escape' }))).toEqual({
      ok: false,
      reason: 'cancel',
    });
    expect(captureCustomKeyboardShortcut(makeKeyEvent({ key: 'Control', ctrlKey: true }))).toEqual({
      ok: false,
      reason: 'modifier_only',
    });
    expect(captureCustomKeyboardShortcut(makeKeyEvent({ key: 'a', code: 'KeyA' }))).toEqual({
      ok: false,
      reason: 'reserved_typing_key',
    });

    const ctrlK = captureCustomKeyboardShortcut(
      makeKeyEvent({ key: 'k', code: 'KeyK', ctrlKey: true })
    );
    expect(ctrlK.ok).toBe(true);
    if (ctrlK.ok) {
      expect(formatCustomShortcutLabel(ctrlK.binding)).toBe('Ctrl+K');
      expect(formatShortcutHint('custom', ctrlK.binding)).toBe('Ctrl+K');
      expect(
        matchesCorrectionShortcut(
          makeKeyEvent({ key: 'K', code: 'KeyK', ctrlKey: true }),
          'custom',
          ctrlK.binding
        )
      ).toBe(true);
      expect(
        matchesCorrectionShortcut(makeKeyEvent({ key: 'k', code: 'KeyK' }), 'custom', ctrlK.binding)
      ).toBe(false);
      expect(isMouseShortcutActive('custom', ctrlK.binding)).toBe(false);
    }

    const customTab = captureCustomKeyboardShortcut(makeKeyEvent({ key: 'Tab', code: 'Tab' }));
    expect(customTab.ok).toBe(true);
    if (customTab.ok) {
      expect(isTabShortcutActive('custom', customTab.binding)).toBe(true);
    }

    expect(captureCustomMouseShortcut(makeMouseEvent({ button: 0 }))).toEqual({
      ok: false,
      reason: 'reserved_primary_click',
    });

    const mouse4 = captureCustomMouseShortcut(makeMouseEvent({ button: 3 }));
    expect(mouse4.ok).toBe(true);
    if (mouse4.ok) {
      expect(formatCustomShortcutLabel(mouse4.binding)).toBe('Mouse 4');
      expect(formatShortcutHint('custom', mouse4.binding)).toBe('Mouse 4');
      expect(isMouseShortcutActive('custom', mouse4.binding)).toBe(true);
      expect(
        matchesMouseCorrectionShortcut(makeMouseEvent({ button: 3 }), 'custom', mouse4.binding)
      ).toBe(true);
      expect(
        matchesMouseCorrectionShortcut(makeMouseEvent({ button: 4 }), 'custom', mouse4.binding)
      ).toBe(false);
    }

    const middleClick = captureCustomMouseShortcut(makeMouseEvent({ button: 1 }));
    expect(middleClick.ok && formatCustomShortcutLabel(middleClick.binding)).toBe('Botão do meio');

    const extraMouse7 = captureCustomMouseShortcut(makeMouseEvent({ button: 6 }));
    expect(extraMouse7.ok && formatCustomShortcutLabel(extraMouse7.binding)).toBe('Mouse 7');

    const altLeft = captureCustomMouseShortcut(makeMouseEvent({ button: 0, altKey: true }));
    expect(altLeft.ok && formatCustomShortcutLabel(altLeft.binding)).toBe('Alt+Botão esquerdo');
  });
});
