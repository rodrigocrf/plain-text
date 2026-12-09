export type SensitiveContentReason = 'API_KEY_PATTERN' | 'PRIVATE_KEY_BLOCK' | 'PAYMENT_CARD_LUHN';

export type SensitiveContentCheckResult =
  { readonly safe: true } | { readonly safe: false; readonly reason: SensitiveContentReason };

const API_KEY_PATTERNS: readonly RegExp[] = [
  /\bAIza[0-9A-Za-z\-_]{30,}\b/,
  /\bgsk_[A-Za-z0-9]{20,}\b/,
  /\bsk-(?:proj-|live-|ant-|or-v1-)?[A-Za-z0-9\-_]{20,}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
];

const PRIVATE_KEY_PATTERN = /-----BEGIN [A-Z ]+PRIVATE KEY-----/;
const CARD_CANDIDATE_PATTERN = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;

const MIN_CARD_DIGITS = 13;
const MAX_CARD_DIGITS = 19;

export function passesLuhnCheck(digits: string): boolean {
  if (digits.length < MIN_CARD_DIGITS || digits.length > MAX_CARD_DIGITS) {
    return false;
  }
  if (/^(\d)\1+$/.test(digits)) {
    return false;
  }

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const code = digits.charCodeAt(i) - 48;
    if (code < 0 || code > 9) {
      return false;
    }
    let digit = code;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function containsValidCardNumber(text: string): boolean {
  const matches = text.match(CARD_CANDIDATE_PATTERN);
  if (!matches) {
    return false;
  }
  for (const candidate of matches) {
    const digits = candidate.replace(/[ -]/g, '');
    if (passesLuhnCheck(digits)) {
      return true;
    }
  }
  return false;
}

export function detectSensitiveContent(text: string): SensitiveContentCheckResult {
  if (PRIVATE_KEY_PATTERN.test(text)) {
    return { safe: false, reason: 'PRIVATE_KEY_BLOCK' };
  }

  for (const pattern of API_KEY_PATTERNS) {
    if (pattern.test(text)) {
      return { safe: false, reason: 'API_KEY_PATTERN' };
    }
  }

  if (containsValidCardNumber(text)) {
    return { safe: false, reason: 'PAYMENT_CARD_LUHN' };
  }

  return { safe: true };
}
