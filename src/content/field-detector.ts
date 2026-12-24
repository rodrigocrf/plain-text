import {
  evaluateFieldEligibility,
  type FieldDescriptor,
  type FieldEligibilityResult,
} from '@/core/security/sensitive-field';

export const SHADOW_HOST_TAG = 'plain-text-host';

const CODE_EDITOR_SELECTOR = [
  '.cm-editor',
  '.cm-content',
  '.CodeMirror',
  '.monaco-editor',
  '.ace_editor',
  '.xterm',
  '.xterm-helper-textarea',
  '.prism-editor',
  '.jp-CodeCell',
  '[data-code-editor="true"]',
  '[data-testid="codemirror-editor"]',
  '[data-mode-id]',
  'code',
  'pre',
].join(', ');
const CANVAS_EDITOR_SELECTOR =
  'canvas, .kix-appview-editor, .docs-texteventtarget-iframe, .kix-canvas-tile-content, [data-canvas-editor="true"]';
const OPT_OUT_SELECTOR = '[data-no-proofread], [data-1p-ignore], [data-lpignore="true"]';

export type EditableFieldElement = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

export interface FieldDetectionOptions {
  readonly allowLocalhostHttp?: boolean;
}

export interface DetectedField {
  readonly element: EditableFieldElement;
  readonly eligibility: FieldEligibilityResult;
}

const MAX_SHADOW_ACTIVE_ELEMENT_DEPTH = 16;

function isHtmlElement(target: EventTarget | null): target is HTMLElement {
  if (target instanceof HTMLElement) {
    return true;
  }
  if (target instanceof Node) {
    const win = target.ownerDocument?.defaultView;
    if (win && target instanceof win.HTMLElement) {
      return true;
    }
  }
  return false;
}

function isInsideOwnShadowHost(el: HTMLElement): boolean {
  if (el.tagName.toLowerCase() === SHADOW_HOST_TAG) {
    return true;
  }
  const root = el.getRootNode();
  return root instanceof ShadowRoot && root.host.tagName.toLowerCase() === SHADOW_HOST_TAG;
}

function isInputOrTextarea(el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement {
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea';
}

function resolveContentEditableRoot(el: HTMLElement): HTMLElement {
  let current = el;
  while (current.parentElement && current.parentElement.isContentEditable) {
    current = current.parentElement;
  }
  return current;
}

export function resolveEventTarget(event: Event): EventTarget | null {
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    if (path.length > 0) {
      return path[0] ?? event.target;
    }
  }
  return event.target;
}

export function resolveDeepActiveElement(doc: Document): HTMLElement | null {
  let current: Element | null = doc.activeElement;
  let depth = 0;

  while (current?.shadowRoot?.activeElement && depth < MAX_SHADOW_ACTIVE_ELEMENT_DEPTH) {
    current = current.shadowRoot.activeElement;
    depth += 1;
  }

  return isHtmlElement(current) ? current : null;
}

export function resolveEditableElement(target: EventTarget | null): EditableFieldElement | null {
  const candidate: EventTarget | null = target instanceof Text ? target.parentElement : target;
  if (!isHtmlElement(candidate)) {
    return null;
  }
  if (isInsideOwnShadowHost(candidate)) {
    return null;
  }
  if (isInputOrTextarea(candidate)) {
    return candidate;
  }
  if (candidate.isContentEditable) {
    return resolveContentEditableRoot(candidate);
  }
  return null;
}

function collectInspectableAttributes(el: HTMLElement): string[] {
  const values: string[] = [];
  const staticAttrs = ['name', 'id', 'placeholder', 'aria-label', 'title'];
  for (const attr of staticAttrs) {
    const val = el.getAttribute(attr);
    if (val) {
      values.push(val);
    }
  }
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith('data-')) {
      values.push(attr.name);
      if (attr.value) {
        values.push(attr.value);
      }
    }
  }
  return values;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden) {
    return false;
  }
  const win = el.ownerDocument.defaultView;
  if (win) {
    const style = win.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  const rect = el.getBoundingClientRect();
  const hasWidth = rect.width > 0 || el.offsetWidth > 0;
  const hasHeight = rect.height > 0 || el.offsetHeight > 0;
  return hasWidth && hasHeight;
}

function isCanvasEditorContext(el: HTMLElement): boolean {
  if (el.closest(CANVAS_EDITOR_SELECTOR) !== null) {
    return true;
  }
  const doc = el.ownerDocument;
  const hostname = doc.defaultView?.location.hostname.toLowerCase() ?? '';
  if (hostname === 'docs.google.com' && doc.querySelector('.kix-appview-editor') !== null) {
    return true;
  }
  return false;
}

function resolveEffectiveSpellcheck(el: HTMLElement): string | null {
  const explicit = el.closest('[spellcheck]')?.getAttribute('spellcheck');
  return explicit ?? null;
}

function resolveEffectivePageOrigin(doc: Document): {
  readonly protocol: string;
  readonly hostname: string;
} {
  const win = doc.defaultView;
  const protocol = win?.location.protocol ?? '';
  const hostname = win?.location.hostname ?? '';
  if (protocol !== 'about:' || !win || win === win.top) {
    return { protocol, hostname };
  }
  try {
    const parentLoc = win.parent.location;
    return {
      protocol: parentLoc.protocol,
      hostname: parentLoc.hostname,
    };
  } catch {
    return { protocol, hostname };
  }
}

function extractFieldDescriptor(
  el: EditableFieldElement,
  options: FieldDetectionOptions
): FieldDescriptor {
  const tagName = el.tagName.toLowerCase();
  const isInput = tagName === 'input';
  const inputType = isInput ? el.getAttribute('type') : null;
  const isFormField = isInputOrTextarea(el);
  const disabled = isFormField ? el.disabled : false;
  const readOnly = isFormField ? el.readOnly : false;
  const origin = resolveEffectivePageOrigin(el.ownerDocument);

  return {
    tagName,
    inputType,
    isContentEditable: el.isContentEditable,
    contentEditableAttr: el.getAttribute('contenteditable'),
    disabled,
    readOnly,
    ariaReadOnly: el.getAttribute('aria-readonly') === 'true',
    isVisible: isElementVisible(el),
    spellcheck: resolveEffectiveSpellcheck(el),
    autocomplete: el.getAttribute('autocomplete'),
    hasOptOutAttribute: el.closest(OPT_OUT_SELECTOR) !== null,
    isInsideCodeEditor: el.closest(CODE_EDITOR_SELECTOR) !== null,
    isInsideCanvasEditor: isCanvasEditorContext(el),
    inspectableAttributes: collectInspectableAttributes(el),
    pageProtocol: origin.protocol,
    pageHostname: origin.hostname,
    allowLocalhostHttp: options.allowLocalhostHttp === true,
  };
}

export function detectEligibleField(
  target: EventTarget | null,
  options: FieldDetectionOptions = {}
): DetectedField | null {
  const element = resolveEditableElement(target);
  if (!element) {
    return null;
  }
  const descriptor = extractFieldDescriptor(element, options);
  const eligibility = evaluateFieldEligibility(descriptor);
  return { element, eligibility };
}
