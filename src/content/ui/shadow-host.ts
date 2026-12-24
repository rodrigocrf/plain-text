import { SHADOW_HOST_TAG } from '@/content/field-detector';
import { SHADOW_STYLES } from '@/content/ui/styles';

const CONTAINED_BUBBLE_EVENTS = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'dblclick',
  'touchstart',
  'touchend',
  'contextmenu',
] as const;

export interface ShadowHostOptions {
  readonly doc?: Document;
  readonly shadowMode?: ShadowRootMode;
}

function isElementNode(node: unknown): node is Element {
  return typeof node === 'object' && node !== null && Reflect.get(node, 'nodeType') === 1;
}

function isTextNode(node: unknown): node is Text {
  return typeof node === 'object' && node !== null && Reflect.get(node, 'nodeType') === 3;
}

export class ShadowHost {
  public readonly hostElement: HTMLElement;
  public readonly container: HTMLDivElement;
  private readonly doc: Document;
  private readonly shadowRoot: ShadowRoot;

  constructor(options: ShadowHostOptions = {}) {
    this.doc = options.doc ?? document;
    const mode = options.shadowMode ?? 'closed';

    const existing = this.doc.querySelector(SHADOW_HOST_TAG);
    if (existing) {
      existing.remove();
    }

    this.hostElement = this.doc.createElement(SHADOW_HOST_TAG);
    this.hostElement.setAttribute('data-plain-text-ui', 'true');
    this.shadowRoot = this.hostElement.attachShadow({ mode });

    this.injectStyles(this.doc);

    this.container = this.doc.createElement('div');
    this.container.className = 'pt-root';
    this.bindBubbleIsolation();
    this.shadowRoot.appendChild(this.container);

    this.ensureMounted();
  }

  private bindBubbleIsolation(): void {
    for (const type of CONTAINED_BUBBLE_EVENTS) {
      this.container.addEventListener(type, (event) => {
        event.stopPropagation();
      });
    }
  }

  private resolveMountParent(anchorField?: Element | null): Element {
    const openDialog = anchorField?.closest('dialog[open]');
    if (openDialog?.isConnected) {
      return openDialog;
    }
    return this.doc.documentElement;
  }

  public ensureMounted(anchorField?: Element | null): void {
    const targetParent = this.resolveMountParent(anchorField);
    if (this.hostElement.parentElement === targetParent && this.hostElement.isConnected) {
      return;
    }
    targetParent.appendChild(this.hostElement);
  }

  private resolveTargetFromComposedPath(event: MouseEvent): Element | null {
    if (typeof event.composedPath !== 'function') {
      return null;
    }
    for (const node of event.composedPath()) {
      const candidate = isElementNode(node) ? node : isTextNode(node) ? node.parentElement : null;
      if (candidate && this.shadowRoot.contains(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private resolveTargetFromPoint(event: MouseEvent): Element | null {
    if (
      (event.clientX === 0 && event.clientY === 0) ||
      typeof this.shadowRoot.elementFromPoint !== 'function'
    ) {
      return null;
    }
    const hit = this.shadowRoot.elementFromPoint(event.clientX, event.clientY);
    return hit && this.shadowRoot.contains(hit) ? hit : null;
  }

  private resolveInternalTarget(event: MouseEvent): Element | null {
    const fromPath = this.resolveTargetFromComposedPath(event);
    if (fromPath) {
      return fromPath;
    }
    const fromPoint = this.resolveTargetFromPoint(event);
    if (fromPoint) {
      return fromPoint;
    }
    const active = this.shadowRoot.activeElement;
    return active && this.shadowRoot.contains(active) ? active : null;
  }

  public forwardShieldedMouseEvent(event: MouseEvent): void {
    const target = this.resolveInternalTarget(event);
    if (!target) {
      return;
    }
    const MouseEventCtor = this.doc.defaultView?.MouseEvent ?? MouseEvent;
    const internalEvent = new MouseEventCtor(event.type, {
      bubbles: true,
      cancelable: true,
      composed: false,
      detail: event.detail,
      button: event.button,
      buttons: event.buttons,
      clientX: event.clientX,
      clientY: event.clientY,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
    });
    target.dispatchEvent(internalEvent);
  }

  private tryAdoptStyles(doc: Document): boolean {
    const SheetCtor = doc.defaultView?.CSSStyleSheet ?? globalThis.CSSStyleSheet;
    if (typeof SheetCtor !== 'function' || !('adoptedStyleSheets' in this.shadowRoot)) {
      return false;
    }
    try {
      const sheet = new SheetCtor();
      if (typeof sheet.replaceSync !== 'function') {
        return false;
      }
      sheet.replaceSync(SHADOW_STYLES);
      this.shadowRoot.adoptedStyleSheets = [sheet];
      return true;
    } catch {
      return false;
    }
  }

  private injectStyles(doc: Document): void {
    if (this.tryAdoptStyles(doc)) {
      return;
    }
    const styleEl = doc.createElement('style');
    styleEl.textContent = SHADOW_STYLES;
    this.shadowRoot.appendChild(styleEl);
  }

  public destroy(): void {
    this.hostElement.remove();
  }
}
