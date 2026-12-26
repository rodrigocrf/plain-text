import {
  CORRECTION_SHORTCUT_SPECS,
  type CorrectionShortcutId,
  type CustomKeyboardShortcut,
  type CustomMouseShortcut,
  type CustomShortcutBinding,
} from '@/shared/constants';

export interface KeyboardShortcutEventLike {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing?: boolean;
}

export interface MouseShortcutEventLike {
  readonly button: number;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

export type CaptureKeyboardShortcutResult =
  | { readonly ok: true; readonly binding: CustomKeyboardShortcut }
  | { readonly ok: false; readonly reason: 'modifier_only' | 'cancel' | 'reserved_typing_key' };

export type CaptureMouseShortcutResult =
  | { readonly ok: true; readonly binding: CustomMouseShortcut }
  | { readonly ok: false; readonly reason: 'reserved_primary_click' };

type PresetShortcutId = Exclude<CorrectionShortcutId, 'custom' | 'disabled'>;

interface ModifierState {
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

interface ShortcutBinding extends ModifierState {
  readonly matchesKey: (event: KeyboardShortcutEventLike) => boolean;
}

const MAX_SHORTCUT_KEY_LENGTH = 32;
const MAX_MOUSE_BUTTON_INDEX = 15;

const MODIFIER_ONLY_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph']);
const RESERVED_UNMODIFIED_EDIT_KEYS = new Set([
  'Backspace',
  'Delete',
  'Enter',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Dead',
  'Process',
  'Unidentified',
]);

const SPECIAL_KEY_LABELS: Readonly<Record<string, string>> = {
  ' ': 'Espaço',
  Spacebar: 'Espaço',
  Space: 'Espaço',
  Enter: 'Enter',
  Tab: 'Tab',
  Insert: 'Insert',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Pause: 'Pause',
  ContextMenu: 'Menu',
  PrintScreen: 'PrintScreen',
  ScrollLock: 'ScrollLock',
  CapsLock: 'CapsLock',
  NumLock: 'NumLock',
  ArrowUp: 'Seta Cima',
  ArrowDown: 'Seta Baixo',
  ArrowLeft: 'Seta Esquerda',
  ArrowRight: 'Seta Direita',
};

const MOUSE_BUTTON_LABELS: Readonly<Record<number, string>> = {
  0: 'Botão esquerdo',
  1: 'Botão do meio',
  2: 'Botão direito',
  3: 'Mouse 4',
  4: 'Mouse 5',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSpaceKey(event: KeyboardShortcutEventLike): boolean {
  return event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';
}

function isLetterRKey(event: KeyboardShortcutEventLike): boolean {
  return event.code === 'KeyR' || event.key.toLowerCase() === 'r';
}

const PRESET_SHORTCUT_BINDINGS: Readonly<Record<PresetShortcutId, ShortcutBinding>> = {
  Tab: {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    matchesKey: (event) => event.key === 'Tab',
  },
  F2: {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    matchesKey: (event) => event.key === 'F2',
  },
  F8: {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    matchesKey: (event) => event.key === 'F8',
  },
  'Alt+Enter': {
    ctrlKey: false,
    altKey: true,
    shiftKey: false,
    metaKey: false,
    matchesKey: (event) => event.key === 'Enter',
  },
  'Ctrl+Shift+Space': {
    ctrlKey: true,
    altKey: false,
    shiftKey: true,
    metaKey: false,
    matchesKey: isSpaceKey,
  },
  'Ctrl+Shift+Enter': {
    ctrlKey: true,
    altKey: false,
    shiftKey: true,
    metaKey: false,
    matchesKey: (event) => event.key === 'Enter',
  },
  'Alt+Shift+R': {
    ctrlKey: false,
    altKey: true,
    shiftKey: true,
    metaKey: false,
    matchesKey: isLetterRKey,
  },
};

function matchesModifiers(event: ModifierState, expected: ModifierState): boolean {
  return (
    event.ctrlKey === expected.ctrlKey &&
    event.altKey === expected.altKey &&
    event.shiftKey === expected.shiftKey &&
    event.metaKey === expected.metaKey
  );
}

function hasCommandModifier(state: ModifierState): boolean {
  return state.ctrlKey || state.altKey || state.metaKey;
}

function hasAnyModifier(state: ModifierState): boolean {
  return hasCommandModifier(state) || state.shiftKey;
}

function isDisallowedCustomKeyboardBinding(binding: CustomKeyboardShortcut): boolean {
  if (binding.key.length === 0 || binding.key.length > MAX_SHORTCUT_KEY_LENGTH) {
    return true;
  }
  if (binding.code.length > MAX_SHORTCUT_KEY_LENGTH) {
    return true;
  }
  if (binding.key === 'Escape' || MODIFIER_ONLY_KEYS.has(binding.key)) {
    return true;
  }
  if (!hasCommandModifier(binding) && binding.key.length === 1) {
    return true;
  }
  if (!hasAnyModifier(binding) && RESERVED_UNMODIFIED_EDIT_KEYS.has(binding.key)) {
    return true;
  }
  return false;
}

function isDisallowedCustomMouseBinding(binding: CustomMouseShortcut): boolean {
  if (
    !Number.isInteger(binding.button) ||
    binding.button < 0 ||
    binding.button > MAX_MOUSE_BUTTON_INDEX
  ) {
    return true;
  }
  if (binding.button === 0 && !hasCommandModifier(binding)) {
    return true;
  }
  return false;
}

function parseModifierFields(raw: Record<string, unknown>): ModifierState | null {
  const { ctrlKey, altKey, shiftKey, metaKey } = raw;
  if (
    typeof ctrlKey !== 'boolean' ||
    typeof altKey !== 'boolean' ||
    typeof shiftKey !== 'boolean' ||
    typeof metaKey !== 'boolean'
  ) {
    return null;
  }
  return { ctrlKey, altKey, shiftKey, metaKey };
}

export function parseCustomShortcutBinding(raw: unknown): CustomShortcutBinding | null {
  if (!isRecord(raw)) {
    return null;
  }
  const modifiers = parseModifierFields(raw);
  if (!modifiers) {
    return null;
  }
  if (raw['kind'] === 'keyboard') {
    const { key, code } = raw;
    if (typeof key !== 'string' || typeof code !== 'string') {
      return null;
    }
    const candidate: CustomKeyboardShortcut = { kind: 'keyboard', key, code, ...modifiers };
    return isDisallowedCustomKeyboardBinding(candidate) ? null : candidate;
  }
  if (raw['kind'] === 'mouse' && typeof raw['button'] === 'number') {
    const candidate: CustomMouseShortcut = { kind: 'mouse', button: raw['button'], ...modifiers };
    return isDisallowedCustomMouseBinding(candidate) ? null : candidate;
  }
  return null;
}

export function captureCustomKeyboardShortcut(
  event: KeyboardShortcutEventLike
): CaptureKeyboardShortcutResult {
  if (event.key === 'Escape' && !hasAnyModifier(event)) {
    return { ok: false, reason: 'cancel' };
  }
  if (MODIFIER_ONLY_KEYS.has(event.key) || event.isComposing === true) {
    return { ok: false, reason: 'modifier_only' };
  }
  const candidate: CustomKeyboardShortcut = {
    kind: 'keyboard',
    key: event.key,
    code: event.code ?? '',
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
  };
  if (isDisallowedCustomKeyboardBinding(candidate)) {
    return { ok: false, reason: 'reserved_typing_key' };
  }
  return { ok: true, binding: candidate };
}

export function captureCustomMouseShortcut(
  event: MouseShortcutEventLike
): CaptureMouseShortcutResult {
  const candidate: CustomMouseShortcut = {
    kind: 'mouse',
    button: event.button,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
  };
  if (isDisallowedCustomMouseBinding(candidate)) {
    return { ok: false, reason: 'reserved_primary_click' };
  }
  return { ok: true, binding: candidate };
}

function matchesCustomKeyboardBinding(
  event: KeyboardShortcutEventLike,
  binding: CustomKeyboardShortcut
): boolean {
  if (!matchesModifiers(event, binding)) {
    return false;
  }
  if (binding.code.length > 0 && event.code && event.code.length > 0) {
    return event.code === binding.code;
  }
  return event.key.toLowerCase() === binding.key.toLowerCase();
}

export function matchesCorrectionShortcut(
  event: KeyboardShortcutEventLike,
  shortcut: CorrectionShortcutId,
  customBinding?: CustomShortcutBinding | null
): boolean {
  if (shortcut === 'disabled' || event.isComposing === true) {
    return false;
  }
  if (shortcut === 'custom') {
    if (customBinding?.kind !== 'keyboard') {
      return false;
    }
    return matchesCustomKeyboardBinding(event, customBinding);
  }
  const binding = PRESET_SHORTCUT_BINDINGS[shortcut];
  return matchesModifiers(event, binding) && binding.matchesKey(event);
}

export function matchesMouseCorrectionShortcut(
  event: MouseShortcutEventLike,
  shortcut: CorrectionShortcutId,
  customBinding?: CustomShortcutBinding | null
): boolean {
  if (shortcut !== 'custom' || customBinding?.kind !== 'mouse') {
    return false;
  }
  return event.button === customBinding.button && matchesModifiers(event, customBinding);
}

export function isMouseShortcutActive(
  shortcut: CorrectionShortcutId,
  customBinding?: CustomShortcutBinding | null
): boolean {
  return shortcut === 'custom' && customBinding?.kind === 'mouse';
}

export function isTabShortcutActive(
  shortcut: CorrectionShortcutId,
  customBinding?: CustomShortcutBinding | null
): boolean {
  if (shortcut === 'Tab') {
    return true;
  }
  return (
    shortcut === 'custom' &&
    customBinding?.kind === 'keyboard' &&
    customBinding.key === 'Tab' &&
    !hasAnyModifier(customBinding)
  );
}

function formatKeyCodeName(code: string): string | null {
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad') && code.length > 6) {
    return `Num ${code.slice(6)}`;
  }
  return SPECIAL_KEY_LABELS[code] ?? null;
}

function formatCustomKeyName(binding: CustomKeyboardShortcut): string {
  const fromCode = formatKeyCodeName(binding.code);
  if (fromCode) {
    return fromCode;
  }
  const fromSpecial = SPECIAL_KEY_LABELS[binding.key];
  if (fromSpecial) {
    return fromSpecial;
  }
  return binding.key.length === 1 ? binding.key.toUpperCase() : binding.key;
}

function formatCustomMouseName(button: number): string {
  return MOUSE_BUTTON_LABELS[button] ?? `Mouse ${String(button + 1)}`;
}

function collectModifierLabels(state: ModifierState): string[] {
  const parts: string[] = [];
  if (state.ctrlKey) {
    parts.push('Ctrl');
  }
  if (state.altKey) {
    parts.push('Alt');
  }
  if (state.shiftKey) {
    parts.push('Shift');
  }
  if (state.metaKey) {
    parts.push('Meta');
  }
  return parts;
}

export function formatCustomShortcutLabel(binding: CustomShortcutBinding): string {
  const parts = collectModifierLabels(binding);
  const mainLabel =
    binding.kind === 'mouse' ? formatCustomMouseName(binding.button) : formatCustomKeyName(binding);
  parts.push(mainLabel);
  return parts.join('+');
}

export function formatShortcutHint(
  shortcut: CorrectionShortcutId,
  customBinding?: CustomShortcutBinding | null
): string | null {
  if (shortcut === 'disabled') {
    return null;
  }
  if (shortcut === 'custom') {
    return customBinding ? formatCustomShortcutLabel(customBinding) : null;
  }
  const label = CORRECTION_SHORTCUT_SPECS[shortcut].shortLabel;
  return label.length > 0 ? label : null;
}
