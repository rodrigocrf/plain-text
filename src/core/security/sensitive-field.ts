export const SENSITIVE_ATTRIBUTE_PATTERN =
  /(pass(word|wd)?|senha|secret|token|api[-_]?key|otp|2fa|mfa|totp|pin|cvv|cvc|csc|card[-_]?num|cartao|cart[aã]o|credit|debit|pagamento|payment|iban|swift|routing|account[-_]?num|conta[-_]?banc|cpf|cnpj|ssn|rg|passaporte|passport|chav[e]?[-_]?pix|seed[-_]?phrase|private[-_]?key)/i;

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

function hasSensitiveAttributeValue(attributes: readonly string[]): boolean {
  return attributes.some((value) => SENSITIVE_ATTRIBUTE_PATTERN.test(value));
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
  if (descriptor.spellcheck?.trim().toLowerCase() === 'false') {
    return 'SPELLCHECK_DISABLED';
  }
  if (descriptor.isInsideCodeEditor) {
    return 'CODE_EDITOR';
  }
  if (descriptor.isInsideCanvasEditor) {
    return 'CANVAS_EDITOR';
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
