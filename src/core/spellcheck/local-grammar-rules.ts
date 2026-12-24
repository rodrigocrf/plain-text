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
      /\b(?:houveram|haviam[ \t]+(?:muitos|muitas|v[aá]rios|v[aá]rias|diversos|diversas|in[uú]meros|in[uú]meras|poucos|poucas|alguns|algumas|pessoas|problemas|erros|reuni[oõ]es|casos|d[uú]vidas|itens|motivos|op[cç][oõ]es|arquivos|mudan[cç]as|tarefas|planilhas))\b/giu,
    description:
      'O verbo "haver" no sentido de existir é impessoal e permanece sempre no singular ("houve", "havia").',
  },
  {
    pattern:
      /\bfazem[ \t]+(?:\d+|meia|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|cem|muitos|muitas|v[aá]rios|v[aá]rias|alguns|algumas|poucos|poucas)[ \t]+(?:anos?|meses?|dias?|semanas?|horas?|minutos?|segundos?|d[eé]cadas?)\b/giu,
    description:
      'O verbo "fazer" indicando tempo decorrido é impessoal e fica sempre no singular ("faz").',
  },
  {
    pattern:
      /\b(meia)(?=[ \t]+(?:sobrecarregad[ao]|cansad[ao]|confus[ao]|nervos[ao]|preocupad[ao]|estranh[ao]|perdid[ao]|triste|chatead[ao]|ocupad[ao]|atrasad[ao]|sumid[ao]|doente|tont[ao]|devagar|lenta|r[aá]pida|dif[ií]cil|complicad[ao]|bagun[cç]ad[ao])\b)/giu,
    captureGroup: 1,
    description:
      'Quando tem valor de advérbio ("um pouco"), "meio" é invariável e não vai para o feminino.',
    suggest: (matched) => applyMatchingCase(matched, 'meio'),
  },
  {
    pattern: /\bsegue[ \t]+anexo[ \t]+(as|os)\b/giu,
    description:
      'Verbo e adjetivo devem concordar em gênero e número com o substantivo seguinte ("seguem anexas/anexos").',
    suggest: (matched, match) => {
      const article = (match[1] ?? 'as').toLowerCase();
      const target = article === 'as' ? 'seguem anexas as' : 'seguem anexos os';
      return applyMatchingCase(matched, target);
    },
  },
  {
    pattern:
      /\bimplic(?:a|am|ou|aram|ava|avam|ar|ar[aá]|aria|e|em)[ \t]+(em)(?=[ \t]+(?:um|uma|o|a|os|as|muitos|muitas|mais|menos|custos?|gastos?|mudan[cç]as?|investimentos?|riscos?|perdas?|atrasos?|problemas?)\b)/giu,
    captureGroup: 1,
    description:
      'O verbo "implicar" no sentido de acarretar é transitivo direto e não exige a preposição "em".',
    suggest: () => '',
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

const HYPHEN_REFORM_SUGGESTIONS: Readonly<Record<string, string>> = {
  'dia-a-dia': 'dia a dia',
  'infra-estrutura': 'infraestrutura',
  'infra-estruturas': 'infraestruturas',
  'auto-avaliação': 'autoavaliação',
  'auto-avaliações': 'autoavaliações',
  'auto-estima': 'autoestima',
  'auto-ajuda': 'autoajuda',
  'auto-escola': 'autoescola',
  'auto-escolas': 'autoescolas',
  'auto-atendimento': 'autoatendimento',
  'auto-conhecimento': 'autoconhecimento',
  'auto-controle': 'autocontrole',
  'auto-didata': 'autodidata',
  'auto-didatas': 'autodidatas',
  'auto-suficiente': 'autossuficiente',
  'auto-suficientes': 'autossuficientes',
  'auto-sustentável': 'autossustentável',
  'extra-oficial': 'extraoficial',
  'extra-oficiais': 'extraoficiais',
  'contra-indicação': 'contraindicação',
  'contra-indicações': 'contraindicações',
  'semi-novo': 'seminovo',
  'semi-novos': 'seminovos',
  'semi-aberto': 'semiaberto',
  'co-autor': 'coautor',
  'co-autores': 'coautores',
};

const CRASE_AND_USAGE_RULES: readonly CaptureRule[] = [
  {
    pattern:
      /(?<!\p{L})(à)(?=[ \t]+(?:partir|pedido|prazo|bordo|p[eé]|l[aá]pis|cavalo|fogo|g[aá]s|[oó]leo|vapor)(?!\p{L}))/giu,
    captureGroup: 1,
    description: 'Não ocorre crase antes de verbos ou de palavras masculinas.',
    suggest: (matched) => applyMatchingCase(matched, 'a'),
  },
  {
    pattern: /(?<!\p{L})(?:em[ \t]+rela[cç][aã]o|devido)[ \t]+(as)(?!\p{L})/giu,
    captureGroup: 1,
    description: 'Usa-se crase pela fusão da preposição "a" com o artigo feminino plural "as".',
    suggest: (matched) => applyMatchingCase(matched, 'às'),
  },
  {
    pattern: /(?<!\p{L})devido[ \t]+(a)(?=[ \t]+falta[ \t]+de(?!\p{L}))/giu,
    captureGroup: 1,
    description: 'Usa-se crase pela fusão da preposição "a" com o artigo feminino "a".',
    suggest: (matched) => applyMatchingCase(matched, 'à'),
  },
  {
    pattern: /(?<!\p{L})daqui[ \t]+(h[aá])(?!\p{L})/giu,
    captureGroup: 1,
    description: 'Para indicar tempo futuro ou distância, usa-se a preposição "a", e não "há".',
    suggest: (matched) => applyMatchingCase(matched, 'a'),
  },
  {
    pattern:
      /(?<!\p{L})(?:o|um|este|esse|aquele|seu|meu|nosso)[ \t]+(por[ \t]+que)(?=[ \t]+(?:de|da|do|das|dos|disso|disto|daquilo)(?!\p{L})|[.,;:!?]|$)/giu,
    captureGroup: 1,
    description:
      'Usa-se "porquê" (junto e com acento) quando substantivado (antecedido por artigo ou determinante).',
    suggest: (matched) => applyMatchingCase(matched, 'porquê'),
  },
  {
    pattern:
      /(?<!\p{L})(?:um|o|este|esse|aquele|seu|meu|nosso)[ \t]+(mal)(?=[ \t]+(?:h[aá]bito|humor|sinal|exemplo|uso|neg[oó]cio|tempo|momento|servi[cç]o|atendimento|funcionamento|desempenho|resultado|comportamento|entendido|gosto|cheiro|jeito|car[aá]ter)(?!\p{L}))/giu,
    captureGroup: 1,
    description: 'Usa-se "mau" (adjetivo, contrário de "bom") para qualificar substantivos.',
    suggest: (matched) => applyMatchingCase(matched, 'mau'),
  },
  {
    pattern:
      /(?<!\p{L})(aonde)(?=[ \t]+(?:[\p{L}]+[ \t]+){0,3}(?:fica|ficam|est[aá]|est[aã]o|mora|moram|trabalha|trabalham|permanece|permanecem)(?!\p{L}))/giu,
    captureGroup: 1,
    description: 'Usa-se "onde" para indicar lugar fixo ou permanência, sem ideia de movimento.',
    suggest: (matched) => applyMatchingCase(matched, 'onde'),
  },
  {
    pattern:
      /(?<!\p{L})(se[cç][aã]o)(?=[ \t]+de[ \t]+(?:treinamento|reuni[aã]o|cinema|terapia|fisioterapia|fotos|perguntas|d[uú]vidas)(?!\p{L}))/giu,
    captureGroup: 1,
    description:
      'Usa-se "sessão" para o período ou encontro de uma atividade; "seção" indica divisão ou setor.',
    suggest: (matched) => applyMatchingCase(matched, 'sessão'),
  },
  {
    pattern:
      /(?<!\p{L})prefer(?:e|em|iu|iam|ia|ir|imos)[ \t]+[^.,;:!?\n]{1,35}?[ \t]+(do[ \t]+que)(?!\p{L})/giu,
    captureGroup: 1,
    description:
      'O verbo "preferir" exige a preposição "a" ("preferir uma coisa a outra"), e não "do que".',
  },
  {
    pattern:
      /(?<!\p{L})assist(?:ir|e|em|iu|imos|iam|indo)[ \t]+(os?)(?=[ \t]+(?:v[ií]deos?|filmes?|jogos?|shows?|cursos?|eventos?|treinamentos?|debates?|epis[oó]dios?)(?!\p{L}))/giu,
    captureGroup: 1,
    description:
      'O verbo "assistir" no sentido de ver ou presenciar exige a preposição "a" ("ao"/"aos").',
    suggest: (matched) => applyMatchingCase(matched, matched.toLowerCase() === 'os' ? 'aos' : 'ao'),
  },
];

const HYPHEN_AND_PROCLISIS_RULES: readonly CaptureRule[] = [
  {
    pattern:
      /\b(dia-a-dia|infra-estruturas?|auto-avalia[cç][oõ]es|auto-avalia[cç][aã]o|auto-estima|auto-ajuda|auto-escolas?|auto-atendimento|auto-conhecimento|auto-controle|auto-didatas?|auto-suficientes?|auto-sustent[aá]vel|extra-oficia(?:l|is)|contra-indica[cç](?:[aã]o|[oõ]es)|semi-novos?|semi-aberto|co-autor(?:es)?)\b/giu,
    captureGroup: 1,
    description: (matched) =>
      matched.toLowerCase() === 'dia-a-dia'
        ? 'Pelo Acordo Ortográfico vigente, a locução "dia a dia" escreve-se sem hífen.'
        : 'Pelo Acordo Ortográfico vigente, não se usa hífen neste composto.',
    suggest: (matched) => {
      const target = HYPHEN_REFORM_SUGGESTIONS[matched.toLowerCase()];
      return target ? applyMatchingCase(matched, target) : undefined;
    },
  },
  {
    pattern:
      /\b(?:n[aã]o|nunca|jamais|ningu[eé]m|que)[ \t]+([\p{L}]{3,}-(se|me|te|nos|lhe|lhes))\b/giu,
    captureGroup: 1,
    description:
      'Palavra atrativa anterior (como pronome relativo ou palavra negativa) exige próclise.',
    suggest: (matched) => {
      const dashIdx = matched.lastIndexOf('-');
      if (dashIdx <= 0) {
        return undefined;
      }
      const verb = matched.slice(0, dashIdx);
      const pronoun = matched.slice(dashIdx + 1);
      return `${pronoun} ${verb}`;
    },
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
  collectRuleSpans(text, CRASE_AND_USAGE_RULES, excluded, issues);
  collectRuleSpans(text, HYPHEN_AND_PROCLISIS_RULES, excluded, issues);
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
