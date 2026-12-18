import { SHADOW_HOST_TAG } from '@/content/field-detector';
import { SHADOW_STYLES } from '@/content/ui/styles';

export interface ShadowHostOptions {
  readonly doc?: Document;
  readonly shadowMode?: ShadowRootMode;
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
    this.shadowRoot.appendChild(this.container);

    this.ensureMounted();
  }

  public ensureMounted(): void {
    if (this.hostElement.isConnected) {
      return;
    }
    this.doc.documentElement.appendChild(this.hostElement);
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
