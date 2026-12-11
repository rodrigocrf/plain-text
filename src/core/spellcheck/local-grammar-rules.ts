import type { SpellChecker } from '@/core/spellcheck/hunspell-checker';
import { findMisspelledWordSpans } from '@/core/spellcheck/word-scanner';
import { mergeTextSpans, type TextSpan } from '@/core/text/text-diff-hunks';
import type { SpellcheckWordSpan } from '@/shared/messages';

const URL_OR_EMAIL_PATTERN =
  /https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\p{L}\p{N}]+\.(?:com|org|net|gov|edu|io|dev|br|app|ai)\b/giu;

const WORD_COUNT_PATTERN = /[\p{L}]+/gu;

interface CaptureRule {
  readonly pattern: RegExp;
  readonly captureGroup?: number;
}

const TYPOGRAPHY_RULES: readonly CaptureRule[] = [
  { pattern: /(?<=\S)[ \t]{2,}(?=\S)/g },
  { pattern: /[ \t]+[,.;:?!]/g },
  { pattern: /[,;:?!](?=[\p{L}])/gu },
  { pattern: /(?:,{2,}|;{2,}|:{2,}|(?<!\.)\.\.(?!\.))/g },
  { pattern: /\b([\p{L}]+)[ \t]+\1\b/giu },
];

const AGREEMENT_RULES: readonly CaptureRule[] = [
  {
    pattern:
      /\b(?:n[oó]s)[ \t]+(?:vai|foi|est[aá]|ta|t[aá]|era|fez|faz|gosta|quer|precisa|pode|tem|tava|estava|chega|chegou|disse|falou|viu|veio|sabe|usa|trabalha|mora|fica|ficou|consegue)\b/giu,
  },
  {
    pattern:
      /\b(?:a[ \t]+gente)[ \t]+(?:vamos|fomos|estamos|somos|fizemos|fazemos|gostamos|queremos|precisamos|podemos|temos|est[aá]vamos|chegamos|falamos|vimos|viemos|sabemos)\b/giu,
  },
  {
    pattern:
      /\b(?:eles|elas|voc[eê]s)[ \t]+(?:vai|foi|est[aá]|ta|t[aá]|era|fez|faz|gosta|quer|precisa|pode|chega|chegou|disse|falou|viu|veio|sabe|usa|trabalha|mora|fica|ficou|consegue)\b/giu,
  },
  {
    pattern: /\b(?:para|pra)[ \t]+mim[ \t]+[\p{L}]+(?:ar|er|ir|or)\b/giu,
  },
  {
    pattern:
      /\b(?:menas|seje|sejem|esteje|estejem|houveram|fazem[ \t]+(?:\d+|dois|duas|tr[eê]s|quatro|cinco|muitos|v[aá]rios|alguns)[ \t]+(?:anos?|meses?|dias?|semanas?|horas?)|haviam[ \t]+(?:muitos|muitas|v[aá]rios|v[aá]rias|pessoas|problemas|erros)|agente[ \t]+(?:vai|foi|pode|tem|quer|precisa|est[aá]|fez|faz))\b/giu,
  },
  {
    pattern:
      /\b(nos)[ \t]+(?:vamos|fomos|estamos|somos|fizemos|fazemos|gostamos|queremos|precisamos|podemos|temos|t[ií]nhamos|est[aá]vamos|chegamos)\b/giu,
    captureGroup: 1,
  },
];

const MISSING_ACCENT_RULES: readonly CaptureRule[] = [
  { pattern: /\b(amanha|virgula|virgulas|sabado|sabados)\b/giu, captureGroup: 1 },
  {
    pattern:
      /\b(?:o|a|os|as|um|uma|no|na|nos|nas|do|da|dos|das|ao|à|de|em|sem|com|seu|sua|meu|minha|esse|essa|este|esta|qual|qualquer|nenhuma|tirar)[ \t]+(numero|numeros|duvida|duvidas|ultimo|ultima|ultimos|ultimas|publico|publica|inicio|credito|debito|pratica|tecnica|critica|fabrica|analise|copia|media|musica|pagina|codigo|horario|relatorio|usuario|conteudo)\b/giu,
    captureGroup: 1,
  },
];

const COMMA_RULES: readonly CaptureRule[] = [
  {
    pattern: /(?<=[\p{L}\p{N}])[ \t]+(mas|por[eé]m|contudo|entretanto|todavia|portanto)\b/giu,
    captureGroup: 1,
  },
  {
    pattern:
      /(?:^|[.!?;:\n][ \t]*)(al[eé]m disso|por exemplo|no entanto|por sorte|por favor|ou seja|isto [eé]|ali[aá]s|portanto|entretanto|contudo|todavia|infelizmente|felizmente|atualmente|normalmente|geralmente|inicialmente|finalmente|segundo meus testes|na verdade|de fato|com certeza|em seguida|por outro lado|dessa forma|desse modo|sendo assim|assim sendo|nesse caso|neste caso)(?=[ \t]+[\p{L}])/giu,
    captureGroup: 1,
  },
  {
    pattern: /(?:^|\n[ \t]*)(oi|ol[aá])(?=[ \t]+[\p{L}]{2,})/giu,
    captureGroup: 1,
  },
  {
    pattern: /(?:^|\n[ \t]*)(Bom dia|Boa tarde|Boa noite)(?=[ \t]+[\p{Lu}][\p{L}]+)/gu,
    captureGroup: 1,
  },
];

const SENTENCE_LOWERCASE_START_RULES: readonly CaptureRule[] = [
  { pattern: /(?:^|[.!?][ \t]+|\n[ \t]*)([\p{Ll}][\p{L}]*)/gu, captureGroup: 1 },
];

export interface LocalWritingCheckOptions {
  readonly enforceSentenceStartCase?: boolean;
}

export function hasAtLeastTwoWords(text: string): boolean {
  WORD_COUNT_PATTERN.lastIndex = 0;
  const first = WORD_COUNT_PATTERN.exec(text);
  if (!first) {
    WORD_COUNT_PATTERN.lastIndex = 0;
    return false;
  }
  const second = WORD_COUNT_PATTERN.exec(text);
  WORD_COUNT_PATTERN.lastIndex = 0;
  return second !== null;
}

function collectExcludedRanges(text: string): TextSpan[] {
  const ranges: TextSpan[] = [];
  URL_OR_EMAIL_PATTERN.lastIndex = 0;
  let match = URL_OR_EMAIL_PATTERN.exec(text);
  while (match !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) {
      URL_OR_EMAIL_PATTERN.lastIndex += 1;
    }
    match = URL_OR_EMAIL_PATTERN.exec(text);
  }
  URL_OR_EMAIL_PATTERN.lastIndex = 0;
  return ranges;
}

function overlapsAny(span: TextSpan, ranges: readonly TextSpan[]): boolean {
  for (const r of ranges) {
    if (span.start < r.end && span.end > r.start) {
      return true;
    }
  }
  return false;
}

function resolveMatchSpan(match: RegExpExecArray, captureGroup?: number): TextSpan | null {
  if (captureGroup === undefined) {
    return { start: match.index, end: match.index + match[0].length };
  }
  const captured = match[captureGroup];
  if (!captured) {
    return null;
  }
  const relativeOffset = match[0].lastIndexOf(captured);
  if (relativeOffset < 0) {
    return null;
  }
  const start = match.index + relativeOffset;
  return { start, end: start + captured.length };
}

function collectRuleSpans(
  text: string,
  rules: readonly CaptureRule[],
  excluded: readonly TextSpan[],
  target: TextSpan[]
): void {
  for (const rule of rules) {
    const matcher = rule.pattern;
    matcher.lastIndex = 0;
    let match = matcher.exec(text);
    while (match !== null) {
      const span = resolveMatchSpan(match, rule.captureGroup);
      if (span && !overlapsAny(span, excluded)) {
        target.push(span);
      }
      if (match[0].length === 0) {
        matcher.lastIndex += 1;
      }
      match = matcher.exec(text);
    }
    matcher.lastIndex = 0;
  }
}

function collectLowercaseSentenceStarts(
  text: string,
  excluded: readonly TextSpan[],
  target: TextSpan[],
  enforceSentenceStartCase?: boolean
): void {
  const shouldEnforce = enforceSentenceStartCase ?? hasAtLeastTwoWords(text);
  if (!shouldEnforce) {
    return;
  }
  collectRuleSpans(text, SENTENCE_LOWERCASE_START_RULES, excluded, target);
}

export function findLocalTypographyAndCaseIssues(
  text: string,
  options?: LocalWritingCheckOptions
): TextSpan[] {
  if (text.trim().length === 0) {
    return [];
  }

  const excluded = collectExcludedRanges(text);
  const issues: TextSpan[] = [];

  collectRuleSpans(text, TYPOGRAPHY_RULES, excluded, issues);
  collectRuleSpans(text, AGREEMENT_RULES, excluded, issues);
  collectRuleSpans(text, MISSING_ACCENT_RULES, excluded, issues);
  collectRuleSpans(text, COMMA_RULES, excluded, issues);
  collectLowercaseSentenceStarts(text, excluded, issues, options?.enforceSentenceStartCase);

  return mergeTextSpans(issues);
}

export function findLocalWritingIssues(
  text: string,
  checker: SpellChecker,
  options?: LocalWritingCheckOptions
): SpellcheckWordSpan[] {
  const spelling = findMisspelledWordSpans(text, checker);
  const localRules = findLocalTypographyAndCaseIssues(text, options);
  return mergeTextSpans([...spelling, ...localRules]);
}
