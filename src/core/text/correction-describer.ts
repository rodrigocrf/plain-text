const PUNCTUATION_NAMES: Readonly<Record<string, string>> = {
  ',': 'vírgula',
  '.': 'ponto final',
  ';': 'ponto e vírgula',
  ':': 'dois-pontos',
  '?': 'ponto de interrogação',
  '!': 'ponto de exclamação',
  '...': 'reticências',
  '…': 'reticências',
  '-': 'hífen',
  '—': 'travessão',
  '–': 'meia-risca',
  '"': 'aspas',
  "'": 'aspas simples',
  '“': 'aspas',
  '”': 'aspas',
};

const COMBINING_MARKS_PATTERN = /[\u0300-\u036f]/g;
const LEADING_PUNCT_PATTERN = /^([^\p{L}\p{N}\s]+)/u;
const TRAILING_PUNCT_PATTERN = /([^\p{L}\p{N}\s]+)$/u;
const SPACE_BEFORE_PUNCT_PATTERN = /^[ \t]+[,.;:?!]/;
const SPACE_AFTER_PUNCT_PATTERN = /[,;:?!][ \t]+[\p{L}\p{N}]/u;

interface PunctuationParts {
  readonly lead: string;
  readonly core: string;
  readonly trail: string;
}

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(COMBINING_MARKS_PATTERN, '');
}

function capitalizeFirst(value: string): string {
  if (value.length === 0) {
    return value;
  }
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function describePunctuationToken(raw: string): string {
  const trimmed = raw.trim();
  return PUNCTUATION_NAMES[trimmed] ?? 'pontuação';
}

function splitBoundaryPunctuation(raw: string): PunctuationParts {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { lead: '', core: '', trail: '' };
  }
  const leadMatch = LEADING_PUNCT_PATTERN.exec(trimmed);
  const lead = leadMatch?.[1] ?? '';
  if (lead.length === trimmed.length) {
    return { lead: '', core: '', trail: trimmed };
  }
  const withoutLead = trimmed.slice(lead.length);
  const trailMatch = TRAILING_PUNCT_PATTERN.exec(withoutLead);
  const trail = trailMatch?.[1] ?? '';
  const core = withoutLead.slice(0, withoutLead.length - trail.length);
  return { lead, core, trail };
}

function describeWhitespaceChange(original: string, corrected: string): string | null {
  if (original.trim().length === 0 && corrected.trim().length === 0) {
    return original.length > corrected.length ? 'Remover espaço extra' : 'Ajustar espaçamento';
  }
  if (original.replace(/\s+/g, '') !== corrected.replace(/\s+/g, '')) {
    return null;
  }
  if (SPACE_BEFORE_PUNCT_PATTERN.test(original) && !SPACE_BEFORE_PUNCT_PATTERN.test(corrected)) {
    return 'Remover espaço antes da pontuação';
  }
  if (SPACE_AFTER_PUNCT_PATTERN.test(corrected) && !SPACE_AFTER_PUNCT_PATTERN.test(original)) {
    return 'Adicionar espaço após a pontuação';
  }
  return original.length > corrected.length ? 'Remover espaço extra' : 'Ajustar espaçamento';
}

function describePunctuationAction(origPunct: string, corrPunct: string): string | null {
  if (origPunct === corrPunct) {
    return null;
  }
  if (origPunct.length === 0) {
    return `adicionar ${describePunctuationToken(corrPunct)}`;
  }
  if (corrPunct.length === 0) {
    return `remover ${describePunctuationToken(origPunct)}`;
  }
  return `trocar ${describePunctuationToken(origPunct)} por ${describePunctuationToken(corrPunct)}`;
}

function isFirstLetterCapitalized(origCore: string, corrCore: string): boolean {
  if (origCore.length === 0 || origCore.length !== corrCore.length) {
    return false;
  }
  return (
    origCore.slice(1) === corrCore.slice(1) &&
    origCore[0] !== corrCore[0] &&
    origCore[0]?.toUpperCase() === corrCore[0]
  );
}

function isRepeatedWordRemoval(origCore: string, corrCore: string): boolean {
  const parts = origCore.split(/\s+/);
  if (parts.length !== 2) {
    return false;
  }
  const first = parts[0]?.toLowerCase() ?? '';
  const second = parts[1]?.toLowerCase() ?? '';
  return first.length > 0 && first === second && first === corrCore.toLowerCase();
}

function describeCoreWordChange(origCore: string, corrCore: string): string {
  if (corrCore.length === 0) {
    return 'Remover trecho redundante';
  }
  if (origCore.length === 0) {
    return 'Inserir termo ausente';
  }
  if (isRepeatedWordRemoval(origCore, corrCore)) {
    return 'Remover palavra repetida';
  }
  if (origCore.toLowerCase() === corrCore.toLowerCase()) {
    return isFirstLetterCapitalized(origCore, corrCore)
      ? 'Corrigir inicial maiúscula'
      : 'Ajustar maiúsculas e minúsculas';
  }
  if (stripDiacritics(origCore).toLowerCase() === stripDiacritics(corrCore).toLowerCase()) {
    const caseChanged = stripDiacritics(origCore) !== stripDiacritics(corrCore);
    return caseChanged ? 'Corrigir maiúscula e acentuação' : 'Corrigir acentuação';
  }
  return origCore.includes(' ') || corrCore.includes(' ')
    ? 'Ajustar concordância ou redação'
    : 'Corrigir ortografia ou concordância';
}

export function describeTextCorrection(originalExcerpt: string, correctedExcerpt: string): string {
  const whitespaceDesc = describeWhitespaceChange(originalExcerpt, correctedExcerpt);
  if (whitespaceDesc) {
    return whitespaceDesc;
  }

  const orig = splitBoundaryPunctuation(originalExcerpt);
  const corr = splitBoundaryPunctuation(correctedExcerpt);
  const trailAction = describePunctuationAction(orig.trail, corr.trail);
  const leadAction = describePunctuationAction(orig.lead, corr.lead);

  if (orig.core === corr.core) {
    if (trailAction) {
      return capitalizeFirst(trailAction);
    }
    if (leadAction) {
      return capitalizeFirst(leadAction);
    }
    return 'Ajustar pontuação';
  }

  const coreDesc = describeCoreWordChange(orig.core, corr.core);
  if (trailAction) {
    return `${coreDesc} e ${trailAction}`;
  }
  if (leadAction) {
    return `${coreDesc} e ajustar pontuação`;
  }
  return coreDesc;
}

export function truncateExcerpt(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`;
}
