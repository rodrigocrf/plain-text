import type { SpellChecker } from '@/core/spellcheck/hunspell-checker';
import {
  findMisspelledWordSpans,
  SPELLING_ISSUE_DESCRIPTION,
} from '@/core/spellcheck/word-scanner';
import type { TextSpan } from '@/core/text/text-diff-hunks';
import type { SpellcheckWordSpan } from '@/shared/messages';

const URL_OR_EMAIL_PATTERN =
  /https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\p{L}\p{N}]+\.(?:com|org|net|gov|edu|io|dev|br|app|ai)\b/giu;

const WORD_COUNT_PATTERN = /[\p{L}]+/gu;
const SENTENCE_CASE_DESCRIPTION = 'Iniciar frase com letra maiúscula';

const ACCENT_SUGGESTIONS: Readonly<Record<string, string>> = {
  amanha: 'amanhã',
  virgula: 'vírgula',
  virgulas: 'vírgulas',
  sabado: 'sábado',
  sabados: 'sábados',
  numero: 'número',
  numeros: 'números',
  duvida: 'dúvida',
  duvidas: 'dúvidas',
  ultimo: 'último',
  ultima: 'última',
  ultimos: 'últimos',
  ultimas: 'últimas',
  publico: 'público',
  publica: 'pública',
  inicio: 'início',
  credito: 'crédito',
  debito: 'débito',
  pratica: 'prática',
  tecnica: 'técnica',
  critica: 'crítica',
  fabrica: 'fábrica',
  analise: 'análise',
  copia: 'cópia',
  media: 'média',
  musica: 'música',
  pagina: 'página',
  codigo: 'código',
  horario: 'horário',
  relatorio: 'relatório',
  usuario: 'usuário',
  conteudo: 'conteúdo',
};

function applyMatchingCase(source: string, targetLower: string): string {
  if (source.length === 0) {
    return targetLower;
  }
  if (source === source.toUpperCase() && source !== source.toLowerCase()) {
    return targetLower.toUpperCase();
  }
  const first = source[0] ?? '';
  if (first === first.toUpperCase() && first !== first.toLowerCase()) {
    return `${targetLower.charAt(0).toUpperCase()}${targetLower.slice(1)}`;
  }
  return targetLower;
}

function suggestAccentedWord(matched: string): string | undefined {
  const target = ACCENT_SUGGESTIONS[matched.toLowerCase()];
  return target ? applyMatchingCase(matched, target) : undefined;
}

interface CaptureRule {
  readonly pattern: RegExp;
  readonly captureGroup?: number;
  readonly description: string;
  readonly suggest?: (matchedText: string, match: RegExpExecArray) => string | undefined;
}

const TYPOGRAPHY_RULES: readonly CaptureRule[] = [
  {
    pattern: /(?<=\S)[ \t]{2,}(?=\S)/g,
    description: 'Remover espaço extra',
    suggest: () => ' ',
  },
  {
    pattern: /[ \t]+[,.;:?!]/g,
    description: 'Remover espaço antes da pontuação',
    suggest: (matched) => matched.trim(),
  },
  {
    pattern: /[,;:?!](?=[\p{L}])/gu,
    description: 'Adicionar espaço após a pontuação',
    suggest: (matched) => `${matched} `,
  },
  {
    pattern: /(?:,{2,}|;{2,}|:{2,}|(?<!\.)\.\.(?!\.))/g,
    description: 'Corrigir pontuação repetida',
    suggest: (matched) => matched[0],
  },
  {
    pattern: /\b([\p{L}]+)[ \t]+\1\b/giu,
    description: 'Remover palavra repetida',
    suggest: (_matched, match) => match[1],
  },
];

const AGREEMENT_RULES: readonly CaptureRule[] = [
  {
    pattern:
      /\b(?:n[oó]s)[ \t]+(?:vai|foi|est[aá]|ta|t[aá]|era|fez|faz|gosta|quer|precisa|pode|tem|tava|estava|chega|chegou|disse|falou|viu|veio|sabe|usa|trabalha|mora|fica|ficou|consegue)\b/giu,
    description: 'Corrigir concordância verbal com "nós"',
  },
  {
    pattern:
      /\b(?:a[ \t]+gente)[ \t]+(?:vamos|fomos|estamos|somos|fizemos|fazemos|gostamos|queremos|precisamos|podemos|temos|est[aá]vamos|chegamos|falamos|vimos|viemos|sabemos)\b/giu,
    description: 'Corrigir concordância verbal com "a gente"',
  },
  {
    pattern:
      /\b(?:eles|elas|voc[eê]s)[ \t]+(?:vai|foi|est[aá]|ta|t[aá]|era|fez|faz|gosta|quer|precisa|pode|chega|chegou|disse|falou|viu|veio|sabe|usa|trabalha|mora|fica|ficou|consegue)\b/giu,
    description: 'Corrigir concordância verbal no plural',
  },
  {
    pattern: /\b(?:para|pra)[ \t]+mim[ \t]+[\p{L}]+(?:ar|er|ir|or)\b/giu,
    description: 'Usar "eu" em vez de "mim" antes do verbo no infinitivo',
  },
  {
    pattern:
      /\b(?:menas|seje|sejem|esteje|estejem|houveram|fazem[ \t]+(?:\d+|dois|duas|tr[eê]s|quatro|cinco|muitos|v[aá]rios|alguns)[ \t]+(?:anos?|meses?|dias?|semanas?|horas?)|haviam[ \t]+(?:muitos|muitas|v[aá]rios|v[aá]rias|pessoas|problemas|erros)|agente[ \t]+(?:vai|foi|pode|tem|quer|precisa|est[aá]|fez|faz))\b/giu,
    description: 'Corrigir concordância ou grafia',
  },
  {
    pattern:
      /\b(nos)[ \t]+(?:vamos|fomos|estamos|somos|fizemos|fazemos|gostamos|queremos|precisamos|podemos|temos|t[ií]nhamos|est[aá]vamos|chegamos)\b/giu,
    captureGroup: 1,
    description: 'Adicionar acento em "nós"',
    suggest: (matched) => applyMatchingCase(matched, 'nós'),
  },
];

const MISSING_ACCENT_RULES: readonly CaptureRule[] = [
  {
    pattern: /\b(amanha|virgula|virgulas|sabado|sabados)\b/giu,
    captureGroup: 1,
    description: 'Corrigir acentuação',
    suggest: suggestAccentedWord,
  },
  {
    pattern:
      /\b(?:o|a|os|as|um|uma|no|na|nos|nas|do|da|dos|das|ao|à|de|em|sem|com|seu|sua|meu|minha|esse|essa|este|esta|qual|qualquer|nenhuma|tirar)[ \t]+(numero|numeros|duvida|duvidas|ultimo|ultima|ultimos|ultimas|publico|publica|inicio|credito|debito|pratica|tecnica|critica|fabrica|analise|copia|media|musica|pagina|codigo|horario|relatorio|usuario|conteudo)\b/giu,
    captureGroup: 1,
    description: 'Corrigir acentuação',
    suggest: suggestAccentedWord,
  },
];

const COMMA_RULES: readonly CaptureRule[] = [
  {
    pattern: /(?<=[\p{L}\p{N}])[ \t]+(mas|por[eé]m|contudo|entretanto|todavia|portanto)\b/giu,
    captureGroup: 1,
    description: 'Adicionar vírgula antes da conjunção',
  },
  {
    pattern:
      /(?:^|[.!?;:\n][ \t]*)(al[eé]m disso|por exemplo|no entanto|por sorte|por favor|ou seja|isto [eé]|ali[aá]s|portanto|entretanto|contudo|todavia|infelizmente|felizmente|atualmente|normalmente|geralmente|inicialmente|finalmente|segundo meus testes|na verdade|de fato|com certeza|em seguida|por outro lado|dessa forma|desse modo|sendo assim|assim sendo|nesse caso|neste caso)(?=[ \t]+[\p{L}])/giu,
    captureGroup: 1,
    description: 'Adicionar vírgula após a expressão introdutória',
    suggest: (matched) => `${matched},`,
  },
  {
    pattern: /(?:^|\n[ \t]*)(oi|ol[aá])(?=[ \t]+[\p{L}]{2,})/giu,
    captureGroup: 1,
    description: 'Adicionar vírgula após a saudação',
    suggest: (matched) => `${matched},`,
  },
  {
    pattern: /(?:^|\n[ \t]*)(Bom dia|Boa tarde|Boa noite)(?=[ \t]+[\p{Lu}][\p{L}]+)/gu,
    captureGroup: 1,
    description: 'Adicionar vírgula após a saudação',
    suggest: (matched) => `${matched},`,
  },
];

const SENTENCE_LOWERCASE_START_RULES: readonly CaptureRule[] = [
  {
    pattern: /(?:^|[.!?][ \t]+|\n[ \t]*)([\p{Ll}][\p{L}]*)/gu,
    captureGroup: 1,
    description: SENTENCE_CASE_DESCRIPTION,
    suggest: (matched) => `${matched.charAt(0).toUpperCase()}${matched.slice(1)}`,
  },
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

function buildRuleIssue(
  text: string,
  span: TextSpan,
  rule: CaptureRule,
  match: RegExpExecArray
): SpellcheckWordSpan {
  const matchedText = text.slice(span.start, span.end);
  const suggestion = rule.suggest?.(matchedText, match);
  return {
    start: span.start,
    end: span.end,
    description: rule.description,
    ...(suggestion !== undefined ? { suggestion } : {}),
  };
}

function collectRuleSpans(
  text: string,
  rules: readonly CaptureRule[],
  excluded: readonly TextSpan[],
  target: SpellcheckWordSpan[]
): void {
  for (const rule of rules) {
    const matcher = rule.pattern;
    matcher.lastIndex = 0;
    let match = matcher.exec(text);
    while (match !== null) {
      const span = resolveMatchSpan(match, rule.captureGroup);
      if (span && !overlapsAny(span, excluded)) {
        target.push(buildRuleIssue(text, span, rule, match));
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
  target: SpellcheckWordSpan[],
  enforceSentenceStartCase?: boolean
): void {
  const shouldEnforce = enforceSentenceStartCase ?? hasAtLeastTwoWords(text);
  if (!shouldEnforce) {
    return;
  }
  collectRuleSpans(text, SENTENCE_LOWERCASE_START_RULES, excluded, target);
}

function isGenericSpelling(span: SpellcheckWordSpan): boolean {
  return span.description === SPELLING_ISSUE_DESCRIPTION || span.description === undefined;
}

function isSpellingAndSentenceCasePair(
  prev: SpellcheckWordSpan,
  next: SpellcheckWordSpan
): boolean {
  const prevIsSpelling = isGenericSpelling(prev);
  const nextIsSpelling = isGenericSpelling(next);
  return (
    (prevIsSpelling && next.description === SENTENCE_CASE_DESCRIPTION) ||
    (nextIsSpelling && prev.description === SENTENCE_CASE_DESCRIPTION)
  );
}

function selectPreferredSpan(
  prev: SpellcheckWordSpan,
  next: SpellcheckWordSpan
): SpellcheckWordSpan {
  const prevIsSpelling = isGenericSpelling(prev);
  const nextIsSpelling = isGenericSpelling(next);
  if (prevIsSpelling && !nextIsSpelling) {
    return next;
  }
  if (!prevIsSpelling && nextIsSpelling) {
    return prev;
  }
  if (next.suggestion !== undefined && prev.suggestion === undefined) {
    return next;
  }
  return prev;
}

function mergeTwoDescribedSpans(
  prev: SpellcheckWordSpan,
  next: SpellcheckWordSpan
): SpellcheckWordSpan {
  const start = prev.start;
  const end = Math.max(prev.end, next.end);

  // Palavra mal grafada no início da frase: combina descrição e evita sugerir palavra ainda errada
  if (isSpellingAndSentenceCasePair(prev, next)) {
    return { start, end, description: 'Iniciar com letra maiúscula e revisar ortografia' };
  }

  const preferred = selectPreferredSpan(prev, next);
  const suggestion =
    preferred.suggestion !== undefined && preferred.start === start && preferred.end === end
      ? preferred.suggestion
      : undefined;

  return {
    start,
    end,
    ...(preferred.description !== undefined ? { description: preferred.description } : {}),
    ...(suggestion !== undefined ? { suggestion } : {}),
  };
}

function mergeDescribedSpans(spans: readonly SpellcheckWordSpan[]): SpellcheckWordSpan[] {
  const valid = spans.filter((s) => s.end > s.start);
  if (valid.length <= 1) {
    return valid;
  }
  const sorted = [...valid].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: SpellcheckWordSpan[] = [];
  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && span.start < prev.end) {
      merged[merged.length - 1] = mergeTwoDescribedSpans(prev, span);
    } else {
      merged.push(span);
    }
  }
  return merged;
}

export function findLocalTypographyAndCaseIssues(
  text: string,
  options?: LocalWritingCheckOptions
): SpellcheckWordSpan[] {
  if (text.trim().length === 0) {
    return [];
  }

  const excluded = collectExcludedRanges(text);
  const issues: SpellcheckWordSpan[] = [];

  collectRuleSpans(text, TYPOGRAPHY_RULES, excluded, issues);
  collectRuleSpans(text, AGREEMENT_RULES, excluded, issues);
  collectRuleSpans(text, MISSING_ACCENT_RULES, excluded, issues);
  collectRuleSpans(text, COMMA_RULES, excluded, issues);
  collectLowercaseSentenceStarts(text, excluded, issues, options?.enforceSentenceStartCase);

  return mergeDescribedSpans(issues);
}

export function findLocalWritingIssues(
  text: string,
  checker: SpellChecker,
  options?: LocalWritingCheckOptions
): SpellcheckWordSpan[] {
  const spelling = findMisspelledWordSpans(text, checker);
  const localRules = findLocalTypographyAndCaseIssues(text, options);
  return mergeDescribedSpans([...spelling, ...localRules]);
}
