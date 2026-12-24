const REACT_OPAQUE_ID_PATTERN = /^(?::[rR][0-9a-zA-Z]+:|«[rR][0-9a-zA-Z]+»|_r_[0-9a-zA-Z]+_)$/;

const COMPOUND_SENSITIVE_TERMS =
  'password|passwd|senha|secret|api[-_\\s]?key|credit[-_\\s]?card|debit[-_\\s]?card|card[-_\\s]?num(?:ber)?|numero[-_\\s]?cartao|n[uú]mero[-_\\s]?cart[aã]o|account[-_\\s]?num|conta[-_\\s]?banc|passaporte|passport|chav[e]?[-_\\s]?pix|seed[-_\\s]?phrase|private[-_\\s]?key|pagamento|payment';

const BOUNDED_SENSITIVE_TERMS =
  'pass|token|otp|2fa|mfa|totp|pin|cvv|cvc|csc|cartao|cart[aã]o|credit|debit|iban|swift|routing|cpf|cnpj|ssn|rg|pix';

export const SENSITIVE_ATTRIBUTE_PATTERN = new RegExp(
  `(?:${COMPOUND_SENSITIVE_TERMS})|(?:(?<![a-z0-9À-ÿ])(?:${BOUNDED_SENSITIVE_TERMS})(?![a-z0-9À-ÿ]))`,
  'i'
);

const ALLOWED_INPUT_TYPES = new Set(['text', 'search']);

const BLOCKED_AUTOCOMPLETE_TOKENS = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-name',
  'cc-given-name',
  'cc-additional-name',
  'cc-family-name',
  'cc-number',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
  'cc-csc',
  'cc-type',
  'webauthn',
  'username',
]);

const ALLOWED_CONTENTEDITABLE_VALUES = new Set(['', 'true', 'plaintext-only']);

export type FieldBlockReason =
  | 'UNSUPPORTED_PROTOCOL'
  | 'NOT_EDITABLE'
  | 'DISALLOWED_INPUT_TYPE'
  | 'DISABLED_OR_READONLY'
  | 'HIDDEN_FIELD'
  | 'EXPLICIT_OPT_OUT'
  | 'SPELLCHECK_DISABLED'
  | 'CODE_EDITOR'
  | 'CANVAS_EDITOR'
  | 'SENSITIVE_AUTOCOMPLETE'
  | 'SENSITIVE_ATTRIBUTE';

export type FieldEligibilityResult =
  { readonly allowed: true } | { readonly allowed: false; readonly reason: FieldBlockReason };

export interface FieldDescriptor {
  readonly tagName: string;
  readonly inputType: string | null;
  readonly isContentEditable: boolean;
  readonly contentEditableAttr: string | null;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly ariaReadOnly: boolean;
  readonly isVisible: boolean;
  readonly spellcheck: string | null;
  readonly autocomplete: string | null;
  readonly hasOptOutAttribute: boolean;
  readonly isInsideCodeEditor: boolean;
  readonly isInsideCanvasEditor: boolean;
  readonly inspectableAttributes: readonly string[];
  readonly pageProtocol: string;
  readonly pageHostname: string;
  readonly allowLocalhostHttp?: boolean;
}

const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1']);

export function isSupportedPageOrigin(
  protocol: string,
  hostname: string,
  allowLocalhostHttp = false
): boolean {
  const normalizedProtocol = protocol.toLowerCase();
  if (normalizedProtocol === 'https:') {
    return true;
  }
  if (
    allowLocalhostHttp &&
    normalizedProtocol === 'http:' &&
    LOCALHOST_HOSTNAMES.has(hostname.toLowerCase())
  ) {
    return true;
  }
  return false;
}

function isEditableTagAllowed(descriptor: FieldDescriptor): FieldBlockReason | null {
  const tag = descriptor.tagName.toLowerCase();

  if (tag === 'textarea') {
    return null;
  }

  if (tag === 'input') {
    const rawType = (descriptor.inputType ?? '').trim().toLowerCase();
    const effectiveType = rawType === '' ? 'text' : rawType;
    return ALLOWED_INPUT_TYPES.has(effectiveType) ? null : 'DISALLOWED_INPUT_TYPE';
  }

  if (descriptor.isContentEditable) {
    const attr = (descriptor.contentEditableAttr ?? 'true').trim().toLowerCase();
    return ALLOWED_CONTENTEDITABLE_VALUES.has(attr) ? null : 'NOT_EDITABLE';
  }

  return 'NOT_EDITABLE';
}

function hasBlockedAutocomplete(autocomplete: string | null): boolean {
  if (!autocomplete) {
    return false;
  }
  const tokens = autocomplete.toLowerCase().trim().split(/\s+/);
  return tokens.some((token) => BLOCKED_AUTOCOMPLETE_TOKENS.has(token));
}

function normalizeAttributeForMatching(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || REACT_OPAQUE_ID_PATTERN.test(trimmed)) {
    return '';
  }
  return trimmed.replace(/([a-z0-9À-ÿ])([A-ZÀ-Þ])/g, '$1 $2').toLowerCase();
}

function hasSensitiveAttributeValue(attributes: readonly string[]): boolean {
  return attributes.some((value) => {
    const normalized = normalizeAttributeForMatching(value);
    return normalized.length > 0 && SENSITIVE_ATTRIBUTE_PATTERN.test(normalized);
  });
}

function isSpellcheckBlockedForField(descriptor: FieldDescriptor): boolean {
  // Em <input> de linha única, spellcheck="false" sinaliza identificadores/códigos técnicos;
  // em <textarea> e contenteditable multilinha (ex.: Google Tradutor, DeepL, ProseMirror),
  // sites desativam o corretor nativo para evitar conflito visual em múltiplos idiomas.
  return (
    descriptor.tagName.toLowerCase() === 'input' &&
    descriptor.spellcheck?.trim().toLowerCase() === 'false'
  );
}

function checkContextBlockReason(descriptor: FieldDescriptor): FieldBlockReason | null {
  if (descriptor.disabled || descriptor.readOnly || descriptor.ariaReadOnly) {
    return 'DISABLED_OR_READONLY';
  }
  if (!descriptor.isVisible) {
    return 'HIDDEN_FIELD';
  }
  if (descriptor.hasOptOutAttribute) {
    return 'EXPLICIT_OPT_OUT';
  }
  if (descriptor.isInsideCodeEditor) {
    return 'CODE_EDITOR';
  }
  if (descriptor.isInsideCanvasEditor) {
    return 'CANVAS_EDITOR';
  }
  if (isSpellcheckBlockedForField(descriptor)) {
    return 'SPELLCHECK_DISABLED';
  }
  return null;
}

export function evaluateFieldEligibility(descriptor: FieldDescriptor): FieldEligibilityResult {
  if (
    !isSupportedPageOrigin(
      descriptor.pageProtocol,
      descriptor.pageHostname,
      descriptor.allowLocalhostHttp === true
    )
  ) {
    return { allowed: false, reason: 'UNSUPPORTED_PROTOCOL' };
  }

  const tagBlockReason = isEditableTagAllowed(descriptor);
  if (tagBlockReason !== null) {
    return { allowed: false, reason: tagBlockReason };
  }

  const contextBlockReason = checkContextBlockReason(descriptor);
  if (contextBlockReason !== null) {
    return { allowed: false, reason: contextBlockReason };
  }

  if (hasBlockedAutocomplete(descriptor.autocomplete)) {
    return { allowed: false, reason: 'SENSITIVE_AUTOCOMPLETE' };
  }

  if (hasSensitiveAttributeValue(descriptor.inspectableAttributes)) {
    return { allowed: false, reason: 'SENSITIVE_ATTRIBUTE' };
  }

  return { allowed: true };
}

export function isSensitiveOrBlockedField(descriptor: FieldDescriptor): boolean {
  return !evaluateFieldEligibility(descriptor).allowed;
}
