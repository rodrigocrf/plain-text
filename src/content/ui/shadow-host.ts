import { SHADOW_HOST_TAG } from '@/content/field-detector';
import { SHADOW_STYLES } from '@/content/ui/styles';

export interface ShadowHostOptions {
  readonly doc?: Document;
  readonly shadowMode?: ShadowRootMode;
}

export class ShadowHost {
  public readonly hostElement: HTMLElement;
  public readonly container: HTMLDivElement;
  private readonly shadowRoot: ShadowRoot;

  constructor(options: ShadowHostOptions = {}) {
    const doc = options.doc ?? document;
    const mode = options.shadowMode ?? 'closed';

    const existing = doc.querySelector(SHADOW_HOST_TAG);
    if (existing) {
      existing.remove();
    }

    this.hostElement = doc.createElement(SHADOW_HOST_TAG);
    this.hostElement.setAttribute('data-plain-text-ui', 'true');
    this.shadowRoot = this.hostElement.attachShadow({ mode });

    this.injectStyles(doc);

    this.container = doc.createElement('div');
    this.container.className = 'pt-root';
    this.shadowRoot.appendChild(this.container);

    const mountPoint = doc.documentElement;
    mountPoint.appendChild(this.hostElement);
  }

  private injectStyles(doc: Document): void {
    const styleEl = doc.createElement('style');
    styleEl.textContent = SHADOW_STYLES;
    this.shadowRoot.appendChild(styleEl);
  }

  public destroy(): void {
    this.hostElement.remove();
  }
}
