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
const SENTENCE_CASE_DESCRIPTION =
  'A primeira palavra da frase ou após pontuação final deve iniciar com letra maiúscula.';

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

const PAROXYTONE_DIPHTHONG_WORDS = new Set([
  'inicio',
  'copia',
  'media',
  'horario',
  'relatorio',
  'usuario',
]);

const EXPLANATORY_INTRO_EXPRESSIONS = new Set([
  'ou seja',
  'isto é',
  'isto e',
  'por exemplo',
  'aliás',
  'alias',
]);

const ADVERSATIVE_INTRO_EXPRESSIONS = new Set([
  'no entanto',
  'entretanto',
  'contudo',
  'todavia',
  'por outro lado',
]);

const CONCLUSIVE_INTRO_EXPRESSIONS = new Set([
  'portanto',
  'dessa forma',
  'desse modo',
  'sendo assim',
  'assim sendo',
  'nesse caso',
  'neste caso',
]);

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

function describeMissingAccentRule(matched: string): string {
  const lower = matched.toLowerCase();
  if (lower === 'amanha') {
    return 'Usa-se o til em "amanhã" para marcar a nasalização da vogal final.';
  }
  if (lower === 'conteudo') {
    return 'A vogal "u" tônica em hiato, sozinha na sílaba, leva acento agudo ("conteúdo").';
  }
  if (PAROXYTONE_DIPHTHONG_WORDS.has(lower)) {
    return 'Paroxítonas terminadas em ditongo crescente levam acento gráfico.';
  }
  return 'Todas as palavras proparoxítonas levam acento gráfico na antepenúltima sílaba.';
}

function describeIntroductoryCommaRule(matched: string): string {
  const normalized = matched.toLowerCase().replace(/\s+/g, ' ');
  if (normalized === 'por favor') {
    return 'Deve haver vírgula após "por favor" por ser uma expressão de cortesia isolada na frase.';
  }
  if (EXPLANATORY_INTRO_EXPRESSIONS.has(normalized)) {
    return 'Deve haver vírgula após expressões explicativas ou retificativas no início da frase.';
  }
  if (ADVERSATIVE_INTRO_EXPRESSIONS.has(normalized)) {
    return 'Deve haver vírgula após conectivos adversativos no início da frase para separar a ideia de oposição.';
  }
  if (CONCLUSIVE_INTRO_EXPRESSIONS.has(normalized)) {
    return 'Deve haver vírgula após conectivos conclusivos no início da frase.';
  }
  return 'Deve haver vírgula após adjunto adverbial ou expressão introdutória deslocada no início da frase.';
}

interface CaptureRule {
  readonly pattern: RegExp;
  readonly captureGroup?: number;
  readonly description: string | ((matchedText: string, match: RegExpExecArray) => string);
  readonly suggest?: (matchedText: string, match: RegExpExecArray) => string | undefined;
}

const TYPOGRAPHY_RULES: readonly CaptureRule[] = [
  {
    pattern: /(?<=\S)[ \t]{2,}(?=\S)/g,
    description: 'Entre palavras deve haver apenas um espaço simples.',
    suggest: () => ' ',
  },
  {
    pattern: /[ \t]+[,.;:?!]/g,
    description: 'Sinais de pontuação devem ficar colados à palavra anterior, sem espaço antes.',
    suggest: (matched) => matched.trim(),
  },
  {
    pattern: /[,;:?!](?=[\p{L}])/gu,
    description: 'Após sinais de pontuação, deve haver um espaço antes da próxima palavra.',
    suggest: (matched) => `${matched} `,
  },
  {
    pattern: /(?:,{2,}|;{2,}|:{2,}|(?<!\.)\.\.(?!\.))/g,
    description:
      'Sinais de pontuação não devem ser repetidos em sequência (para pausa, use reticências "...").',
    suggest: (matched) => matched[0],
  },
  {
    pattern: /\b([\p{L}]+)[ \t]+\1\b/giu,
    description:
      'Palavra repetida em sequência sem função enfática; mantenha apenas uma ocorrência.',
    suggest: (_matched, match) => match[1],
  },
];

const AGREEMENT_RULES: readonly CaptureRule[] = [
  {
    pattern:
      /\b(?:n[oó]s)[ \t]+(?:vai|foi|est[aá]|ta|t[aá]|era|fez|faz|gosta|quer|precisa|pode|tem|tava|estava|chega|chegou|disse|falou|viu|veio|sabe|usa|trabalha|mora|fica|ficou|consegue)\b/giu,
    description: 'O verbo deve concordar com o sujeito "nós" na 1ª pessoa do plural.',
  },
  {
    pattern:
      /\b(?:a[ \t]+gente)[ \t]+(?:vamos|fomos|estamos|somos|fizemos|fazemos|gostamos|queremos|precisamos|podemos|temos|est[aá]vamos|chegamos|falamos|vimos|viemos|sabemos)\b/giu,
    description: 'A locução "a gente" exige o verbo conjugado na 3ª pessoa do singular.',
  },
  {
    pattern:
      /\b(?:eles|elas|voc[eê]s)[ \t]+(?:vai|foi|est[aá]|ta|t[aá]|era|fez|faz|gosta|quer|precisa|pode|chega|chegou|disse|falou|viu|veio|sabe|usa|trabalha|mora|fica|ficou|consegue)\b/giu,
    description: 'O verbo deve concordar no plural com o sujeito "eles", "elas" ou "vocês".',
  },
  {
    pattern: /\b(?:para|pra)[ \t]+mim[ \t]+[\p{L}]+(?:ar|er|ir|or)\b/giu,
    description:
      'Antes de verbo no infinitivo, usa-se o pronome reto "eu" como sujeito, e não "mim".',
  },
  {
    pattern: /\bmenas\b/giu,
    description: '"Menos" é advérbio invariável e não admite forma no feminino ("menas").',
    suggest: (matched) => applyMatchingCase(matched, 'menos'),
  },
  {
    pattern: /\b(?:seje|sejem|esteje|estejem)\b/giu,
    description:
      'No presente do subjuntivo, os verbos "ser" e "estar" conjugam-se como "seja(m)" e "esteja(m)".',
  },
  {
    pattern:
      /\b(?:houveram|haviam[ \t]+(?:muitos|muitas|v[aá]rios|v[aá]rias|pessoas|problemas|erros))\b/giu,
    description:
      'O verbo "haver" no sentido de existir é impessoal e permanece sempre no singular ("houve", "havia").',
  },
  {
    pattern:
      /\bfazem[ \t]+(?:\d+|dois|duas|tr[eê]s|quatro|cinco|muitos|v[aá]rios|alguns)[ \t]+(?:anos?|meses?|dias?|semanas?|horas?)\b/giu,
    description:
      'O verbo "fazer" indicando tempo decorrido é impessoal e fica sempre no singular ("faz").',
  },
  {
    pattern: /\bagente[ \t]+(?:vai|foi|pode|tem|quer|precisa|est[aá]|fez|faz)\b/giu,
    description:
      'Usa-se "a gente" (separado) como pronome equivalente a "nós"; "agente" (junto) refere-se a quem age.',
  },
  {
    pattern:
      /\b(nos)[ \t]+(?:vamos|fomos|estamos|somos|fizemos|fazemos|gostamos|queremos|precisamos|podemos|temos|t[ií]nhamos|est[aá]vamos|chegamos)\b/giu,
    captureGroup: 1,
    description:
      'O pronome reto "nós" é monossílabo tônico terminado em "os" e exige acento agudo.',
    suggest: (matched) => applyMatchingCase(matched, 'nós'),
  },
];

const MISSING_ACCENT_RULES: readonly CaptureRule[] = [
  {
    pattern: /\b(amanha|virgula|virgulas|sabado|sabados)\b/giu,
    captureGroup: 1,
    description: describeMissingAccentRule,
    suggest: suggestAccentedWord,
  },
  {
    pattern:
      /\b(?:o|a|os|as|um|uma|no|na|nos|nas|do|da|dos|das|ao|à|de|em|sem|com|seu|sua|meu|minha|esse|essa|este|esta|qual|qualquer|nenhuma|tirar)[ \t]+(numero|numeros|duvida|duvidas|ultimo|ultima|ultimos|ultimas|publico|publica|inicio|credito|debito|pratica|tecnica|critica|fabrica|analise|copia|media|musica|pagina|codigo|horario|relatorio|usuario|conteudo)\b/giu,
    captureGroup: 1,
    description: describeMissingAccentRule,
    suggest: suggestAccentedWord,
  },
];

const COMMA_RULES: readonly CaptureRule[] = [
  {
    pattern: /(?<=[\p{L}\p{N}])[ \t]+(mas|por[eé]m|contudo|entretanto|todavia)\b/giu,
    captureGroup: 1,
    description: (matched) =>
      `Deve haver vírgula antes de "${matched.toLowerCase()}" porque, neste caso, indica oposição.`,
  },
  {
    pattern: /(?<=[\p{L}\p{N}])[ \t]+(portanto)\b/giu,
    captureGroup: 1,
    description: 'Deve haver vírgula antes de "portanto" porque introduz uma conclusão.',
  },
  {
    pattern:
      /(?:^|[.!?;:\n][ \t]*)(al[eé]m disso|por exemplo|no entanto|por sorte|por favor|ou seja|isto [eé]|ali[aá]s|portanto|entretanto|contudo|todavia|infelizmente|felizmente|atualmente|normalmente|geralmente|inicialmente|finalmente|segundo meus testes|na verdade|de fato|com certeza|em seguida|por outro lado|dessa forma|desse modo|sendo assim|assim sendo|nesse caso|neste caso)(?=[ \t]+[\p{L}])/giu,
    captureGroup: 1,
    description: describeIntroductoryCommaRule,
    suggest: (matched) => `${matched},`,
  },
  {
    pattern: /(?:^|\n[ \t]*)(oi|ol[aá])(?=[ \t]+[\p{L}]{2,})/giu,
    captureGroup: 1,
    description: 'Deve haver vírgula após a saudação para separá-la do vocativo ou da mensagem.',
    suggest: (matched) => `${matched},`,
  },
  {
    pattern: /(?:^|\n[ \t]*)(Bom dia|Boa tarde|Boa noite)(?=[ \t]+[\p{Lu}][\p{L}]+)/gu,
    captureGroup: 1,
    description: 'Deve haver vírgula após a saudação para separá-la do vocativo ou da mensagem.',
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

function resolveRuleDescription(
  rule: CaptureRule,
  matchedText: string,
  match: RegExpExecArray
): string {
  return typeof rule.description === 'function'
    ? rule.description(matchedText, match)
    : rule.description;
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
    description: resolveRuleDescription(rule, matchedText, match),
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
    return {
      start,
      end,
      description:
        'A frase deve iniciar com letra maiúscula e a grafia da palavra precisa seguir a norma ortográfica.',
    };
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
