import { SHADOW_HOST_TAG } from '@/content/field-detector';

export type ShieldedMouseForwarder = (event: MouseEvent) => void;

interface WindowShieldRecord {
  refCount: number;
  forwarder: ShieldedMouseForwarder | null;
  readonly removeListeners: () => void;
}

const STOP_ONLY_EVENTS = [
  'pointerdown',
  'pointerup',
  'mouseup',
  'touchstart',
  'touchend',
  'contextmenu',
] as const;

const FORWARDED_MOUSE_EVENTS = ['click', 'dblclick'] as const;

const windowShields = new WeakMap<Window, WindowShieldRecord>();

function isHostElementNode(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) {
    return false;
  }
  if (Reflect.get(node, 'nodeType') !== 1) {
    return false;
  }
  const tagName: unknown = Reflect.get(node, 'tagName');
  return typeof tagName === 'string' && tagName.toLowerCase() === SHADOW_HOST_TAG;
}

export function isPlainTextHostEvent(event: Event): boolean {
  if (isHostElementNode(event.target)) {
    return true;
  }
  if (typeof event.composedPath === 'function') {
    return event.composedPath().some((node) => isHostElementNode(node));
  }
  return false;
}

function isMouseLikeEvent(event: Event, win: Window): event is MouseEvent {
  if (event instanceof MouseEvent) {
    return true;
  }
  const winMouseEvent: unknown = Reflect.get(win, 'MouseEvent');
  return typeof winMouseEvent === 'function' && event instanceof winMouseEvent;
}

interface ShieldHandlers {
  readonly handleStopOnly: (event: Event) => void;
  readonly handleMouseDown: (event: Event) => void;
  readonly handleForwardedMouse: (event: Event) => void;
}

function buildShieldHandlers(win: Window, record: WindowShieldRecord): ShieldHandlers {
  return {
    handleStopOnly: (event: Event): void => {
      if (!isPlainTextHostEvent(event)) {
        return;
      }
      event.stopImmediatePropagation();
      event.stopPropagation();
    },
    handleMouseDown: (event: Event): void => {
      if (!isPlainTextHostEvent(event)) {
        return;
      }
      // Impede perda de foco do campo da página e bloqueia handlers click-outside (ex.: Google Keep)
      event.preventDefault();
      event.stopImmediatePropagation();
      event.stopPropagation();
    },
    handleForwardedMouse: (event: Event): void => {
      if (!isPlainTextHostEvent(event)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      event.stopPropagation();
      if (record.forwarder && isMouseLikeEvent(event, win)) {
        record.forwarder(event);
      }
    },
  };
}

function toggleShieldListeners(
  win: Window,
  handlers: ShieldHandlers,
  action: 'add' | 'remove'
): void {
  const method = action === 'add' ? 'addEventListener' : 'removeEventListener';
  for (const type of STOP_ONLY_EVENTS) {
    win[method](type, handlers.handleStopOnly, true);
  }
  win[method]('mousedown', handlers.handleMouseDown, true);
  for (const type of FORWARDED_MOUSE_EVENTS) {
    win[method](type, handlers.handleForwardedMouse, true);
  }
}

function createWindowShield(win: Window): WindowShieldRecord {
  const record: WindowShieldRecord = {
    refCount: 0,
    forwarder: null,
    removeListeners: () => undefined,
  };
  const handlers = buildShieldHandlers(win, record);
  toggleShieldListeners(win, handlers, 'add');

  return {
    get refCount() {
      return record.refCount;
    },
    set refCount(value: number) {
      record.refCount = value;
    },
    get forwarder() {
      return record.forwarder;
    },
    set forwarder(value: ShieldedMouseForwarder | null) {
      record.forwarder = value;
    },
    removeListeners: () => {
      toggleShieldListeners(win, handlers, 'remove');
    },
  };
}

function getOrCreateWindowShield(win: Window): WindowShieldRecord {
  let existing = windowShields.get(win);
  if (!existing) {
    existing = createWindowShield(win);
    windowShields.set(win, existing);
  }
  return existing;
}

function releaseWindowShield(win: Window, record: WindowShieldRecord): void {
  record.refCount = Math.max(0, record.refCount - 1);
  if (record.refCount === 0) {
    record.forwarder = null;
    record.removeListeners();
    windowShields.delete(win);
  }
}

/**
 * Instala o guard de captura em `window` (preferencialmente em `document_start`),
 * garantindo precedência sobre listeners click-outside de modais (Google Keep, Radix, MUI, Notion).
 */
export function installUiEventShield(win: Window): () => void {
  const record = getOrCreateWindowShield(win);
  record.refCount += 1;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    releaseWindowShield(win, record);
  };
}

/**
 * Conecta o encaminhador interno do ShadowHost ao shield ativo (instalando-o se necessário).
 */
export function attachUiEventShield(win: Window, forwarder: ShieldedMouseForwarder): () => void {
  const record = getOrCreateWindowShield(win);
  record.refCount += 1;
  record.forwarder = forwarder;
  let detached = false;
  return () => {
    if (detached) {
      return;
    }
    detached = true;
    if (record.forwarder === forwarder) {
      record.forwarder = null;
    }
    releaseWindowShield(win, record);
  };
}
