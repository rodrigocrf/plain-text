export interface CorrectionExplanation {
  readonly original: string;
  readonly corrected: string;
  readonly rule: string;
}

export interface CorrectionContext {
  readonly beforeOriginal?: string;
  readonly afterOriginal?: string;
  readonly beforeCorrected?: string;
  readonly afterCorrected?: string;
}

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
const LEADING_WORD_PATTERN = /^\s*([\p{L}\p{N}]+)/u;
const LEADING_TWO_WORDS_PATTERN = /^\s*([\p{L}\p{N}]+)[ \t]+([\p{L}\p{N}]+)/u;
const TRAILING_WORD_PATTERN = /([\p{L}\p{N}]+)\s*$/u;
const SENTENCE_BOUNDARY_END_PATTERN = /(?:^|[.!?\n]\s*)$/;
const ENUMERATION_AHEAD_PATTERN = /^\s*[\p{L}\p{N}]+(?:[ \t]+[\p{L}\p{N}]+)?(?:,|(?:\s+e\b))/iu;

const ADVERSATIVE_WORDS = new Set(['mas', 'porém', 'porem', 'contudo', 'entretanto', 'todavia']);
const ADVERSATIVE_PHRASES = new Set(['no entanto']);
const CONCLUSIVE_WORDS = new Set(['portanto', 'logo']);
const CONCLUSIVE_PHRASES = new Set([
  'por isso',
  'dessa forma',
  'desse modo',
  'assim sendo',
  'sendo assim',
]);
const EXPLANATORY_PHRASES = new Set(['ou seja', 'isto é', 'isto e', 'por exemplo']);
const EXPLANATORY_WORDS = new Set(['pois', 'porque']);
const EXPLANATORY_CLAUSE_PHRASES = new Set(['visto que', 'já que', 'ja que']);
const SEMICOLON_CONJUNCTIONS = new Set([
  'porém',
  'porem',
  'contudo',
  'entretanto',
  'todavia',
  'portanto',
  'logo',
]);
const INTERCALATED_WORDS = new Set([
  'consequentemente',
  'portanto',
  'porém',
  'porem',
  'contudo',
  'entretanto',
  'todavia',
  'aliás',
  'alias',
  'inclusive',
  'felizmente',
  'infelizmente',
  'atualmente',
  'normalmente',
  'geralmente',
  'finalmente',
  'inicialmente',
]);
const INTERCALATED_PHRASES = new Set([
  'por exemplo',
  'isto é',
  'isto e',
  'ou seja',
  'por favor',
  'na verdade',
  'de fato',
  'no entanto',
  'além disso',
  'alem disso',
  'por sorte',
  'com certeza',
  'em geral',
  'por outro',
]);
const GREETING_WORDS = new Set(['oi', 'olá', 'ola']);
const GREETING_END_PATTERN = /(?:^|[.!?\n]\s*)(?:oi|ol[aá]|bom dia|boa tarde|boa noite)$/iu;
const VOCATIVE_WORDS = new Set([
  'amigo',
  'amiga',
  'pessoal',
  'galera',
  'senhor',
  'senhora',
  'doutor',
  'doutora',
  'professor',
  'professora',
]);
const SUBORDINATE_STARTERS = new Set([
  'quando',
  'se',
  'caso',
  'embora',
  'como',
  'enquanto',
  'apesar',
  'conforme',
  'segundo',
]);
const INTRODUCTORY_ADVERBIALS = new Set([
  'hoje',
  'ontem',
  'amanhã',
  'amanha',
  'atualmente',
  'normalmente',
  'geralmente',
  'inicialmente',
  'finalmente',
  'infelizmente',
  'felizmente',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'durante',
  'após',
  'apos',
  'antes',
  'depois',
  'por',
  'além',
  'alem',
  'dessa',
  'desse',
  'nesse',
  'neste',
  'sendo',
  'assim',
]);
const PREPOSITION_WORDS = new Set([
  'a',
  'ao',
  'aos',
  'à',
  'às',
  'de',
  'do',
  'da',
  'dos',
  'das',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'com',
  'para',
  'por',
]);

const SPECIFIC_WORD_PAIR_RULES: Readonly<Record<string, string>> = {
  'a->à': 'Usa-se crase pela fusão da preposição "a" com o artigo ou pronome feminino seguinte.',
  'as->às': 'Usa-se crase pela fusão da preposição "a" com o artigo feminino plural "as".',
  'aquele->àquele': 'Usa-se crase pela fusão da preposição "a" com o pronome "aquele".',
  'aquela->àquela': 'Usa-se crase pela fusão da preposição "a" com o pronome "aquela".',
  'aqueles->àqueles': 'Usa-se crase pela fusão da preposição "a" com o pronome "aqueles".',
  'aquelas->àquelas': 'Usa-se crase pela fusão da preposição "a" com o pronome "aquelas".',
  'aquilo->àquilo': 'Usa-se crase pela fusão da preposição "a" com o pronome "aquilo".',
  'à->a':
    'Não ocorre crase neste contexto por não haver fusão obrigatória da preposição "a" com artigo feminino.',
  'às->as':
    'Não ocorre crase neste contexto por não haver fusão obrigatória da preposição "a" com artigo feminino.',
  'mas->mais':
    'Usa-se "mais" (com "i") para indicar adição ou intensidade, e não "mas" (oposição).',
  'mais->mas': 'Usa-se "mas" (sem "i") porque, neste caso, a conjunção indica oposição.',
  'mal->mau': 'Usa-se "mau" (adjetivo, contrário de "bom") para qualificar substantivos.',
  'mau->mal': 'Usa-se "mal" (advérbio, contrário de "bem") para modificar verbos ou adjetivos.',
  'a->há': 'Usa-se "há" (verbo haver) para indicar tempo decorrido ou sentido de existir.',
  'há->a': 'Usa-se a preposição "a" para tempo futuro ou distância, e não o verbo "há".',
  'onde->aonde': 'Usa-se "aonde" com verbos que indicam movimento e exigem a preposição "a".',
  'aonde->onde': 'Usa-se "onde" para indicar lugar fixo ou permanência, sem ideia de movimento.',
  'porque->por que':
    'Usa-se "por que" (separado e sem acento) em perguntas ou quando equivale a "pelo qual".',
  'por que->porque': 'Usa-se "porque" (junto e sem acento) em respostas, explicações ou causas.',
  'porque->por quê':
    'Usa-se "por quê" (separado e com acento) no final de frase ou antes de pausa.',
  'por que->por quê':
    'Usa-se "por quê" (separado e com acento) no final de frase ou antes de pausa.',
  'porque->porquê':
    'Usa-se "porquê" (junto e com acento) quando tem valor de substantivo ("o motivo").',
  'por que->porquê':
    'Usa-se "porquê" (junto e com acento) quando tem valor de substantivo ("o motivo").',
  'mim->eu': 'Antes de verbo no infinitivo, usa-se o pronome reto "eu" como sujeito, e não "mim".',
  'agente->a gente': 'Usa-se "a gente" (separado) como pronome equivalente a "nós".',
  'a gente->agente': 'Usa-se "agente" (junto) para designar quem age ou exerce uma função.',
  'tem->têm':
    'Usa-se acento circunflexo em "têm" para concordar com o sujeito na 3ª pessoa do plural.',
  'têm->tem': 'Sem acento circunflexo, "tem" concorda com o sujeito na 3ª pessoa do singular.',
  'vem->vêm':
    'Usa-se acento circunflexo em "vêm" para concordar com o sujeito na 3ª pessoa do plural.',
  'vêm->vem': 'Sem acento circunflexo, "vem" concorda com o sujeito na 3ª pessoa do singular.',
  'nos->nós': 'O pronome reto "nós" é monossílabo tônico terminado em "os" e exige acento agudo.',
  'e->é': 'A forma verbal "é" (verbo ser) leva acento agudo para se distinguir da conjunção "e".',
  'esta->está':
    'A forma verbal "está" (oxítona terminada em "a") leva acento agudo, diferente do pronome "esta".',
  'pode->pôde':
    'Usa-se acento circunflexo em "pôde" no passado para diferenciá-lo de "pode" no presente.',
  'por->pôr': 'O verbo "pôr" leva acento diferencial para se distinguir da preposição "por".',
  'senão->se não': 'Usa-se "se não" (separado) em orações condicionais, equivalendo a "caso não".',
  'se não->senão': 'Usa-se "senão" (junto) com sentido de "caso contrário", "exceto" ou "mas sim".',
  'afim->a fim':
    'Usa-se "a fim" (separado) na locução "a fim de", indicando finalidade ou interesse.',
  'a fim->afim': 'Usa-se "afim" (junto) como adjetivo com sentido de afinidade ou semelhança.',
  'trás->traz': 'Usa-se "traz" (com "z") como forma conjugada do verbo "trazer".',
  'traz->trás':
    'Usa-se "trás" (com "s" e acento) como advérbio de lugar, geralmente após preposição.',
  'houveram->houve':
    'O verbo "haver" no sentido de existir é impessoal e permanece sempre no singular ("houve").',
  'haviam->havia':
    'O verbo "haver" no sentido de existir é impessoal e permanece sempre no singular ("havia").',
  'fazem->faz':
    'O verbo "fazer" indicando tempo decorrido é impessoal e fica sempre no singular ("faz").',
  'menas->menos': '"Menos" é advérbio invariável e não admite forma no feminino ("menas").',
  'seje->seja': 'No presente do subjuntivo, o verbo "ser" conjuga-se como "seja".',
  'sejem->sejam': 'No presente do subjuntivo, o verbo "ser" conjuga-se como "sejam".',
  'esteje->esteja': 'No presente do subjuntivo, o verbo "estar" conjuga-se como "esteja".',
  'estejem->estejam': 'No presente do subjuntivo, o verbo "estar" conjuga-se como "estejam".',
  'concerteza->com certeza': 'A locução adverbial "com certeza" escreve-se sempre separada.',
  'derrepente->de repente': 'A locução adverbial "de repente" escreve-se sempre separada.',
  'porisso->por isso': 'A expressão conclusiva "por isso" escreve-se sempre separada.',
  'apartir->a partir': 'A locução "a partir" escreve-se sempre separada.',
  'meia->meio':
    'Quando tem valor de advérbio ("um pouco"), "meio" é invariável e não varia em gênero.',
  'seção->sessão':
    'Usa-se "sessão" para o período ou encontro de uma atividade; "seção" indica divisão ou setor.',
  'sessão->seção':
    'Usa-se "seção" para divisão, departamento ou parte; "sessão" indica período ou encontro.',
  'segue->seguem': 'O verbo "seguir" deve concordar em número com o sujeito no plural.',
  'anexo->anexas':
    'O adjetivo "anexo" concorda em gênero e número com o substantivo a que se refere.',
  'anexo->anexos':
    'O adjetivo "anexo" concorda em gênero e número com o substantivo a que se refere.',
  'anexo->anexa':
    'O adjetivo "anexo" concorda em gênero e número com o substantivo a que se refere.',
};

interface PunctuationParts {
  readonly lead: string;
  readonly core: string;
  readonly trail: string;
}

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(COMBINING_MARKS_PATTERN, '');
}

function lowercaseFirst(value: string): string {
  if (value.length === 0) {
    return value;
  }
  return `${value.charAt(0).toLowerCase()}${value.slice(1)}`;
}

function stripTrailingPeriod(value: string): string {
  return value.endsWith('.') ? value.slice(0, -1) : value;
}

function describePunctuationToken(raw: string): string {
  const trimmed = raw.trim();
  return PUNCTUATION_NAMES[trimmed] ?? 'pontuação';
}

function extractLeadingWord(text: string | undefined): string {
  if (!text) {
    return '';
  }
  return LEADING_WORD_PATTERN.exec(text)?.[1] ?? '';
}

function extractLeadingTwoWords(text: string | undefined): string {
  if (!text) {
    return '';
  }
  const match = LEADING_TWO_WORDS_PATTERN.exec(text);
  if (!match?.[1] || !match[2]) {
    return '';
  }
  return `${match[1]} ${match[2]}`;
}

function extractTrailingWord(text: string | undefined): string {
  if (!text) {
    return '';
  }
  return TRAILING_WORD_PATTERN.exec(text)?.[1] ?? '';
}

function extractCurrentClausePrefix(beforeText: string | undefined): string {
  if (!beforeText) {
    return '';
  }
  const lastBreak = Math.max(
    beforeText.lastIndexOf('.'),
    beforeText.lastIndexOf('!'),
    beforeText.lastIndexOf('?'),
    beforeText.lastIndexOf('\n'),
    beforeText.lastIndexOf(';')
  );
  return (lastBreak >= 0 ? beforeText.slice(lastBreak + 1) : beforeText).trim();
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
    return original.length > corrected.length
      ? 'Entre palavras deve haver apenas um espaço simples.'
      : 'O espaçamento deve seguir o padrão de um espaço simples entre termos.';
  }
  if (original.replace(/\s+/g, '') !== corrected.replace(/\s+/g, '')) {
    return null;
  }
  if (SPACE_BEFORE_PUNCT_PATTERN.test(original) && !SPACE_BEFORE_PUNCT_PATTERN.test(corrected)) {
    return 'Sinais de pontuação devem ficar colados à palavra anterior, sem espaço antes.';
  }
  if (SPACE_AFTER_PUNCT_PATTERN.test(corrected) && !SPACE_AFTER_PUNCT_PATTERN.test(original)) {
    return 'Após sinais de pontuação, deve haver um espaço antes da próxima palavra.';
  }
  return original.length > corrected.length
    ? 'Entre palavras deve haver apenas um espaço simples.'
    : 'O espaçamento deve seguir o padrão de um espaço simples entre termos.';
}

function matchIntercalatedOneWord(afterCorr: string): string | null {
  const word = /^\s*([\p{L}]+),/u.exec(afterCorr)?.[1]?.toLowerCase();
  if (!word) {
    return null;
  }
  return INTERCALATED_WORDS.has(word) || word.endsWith('mente') ? word : null;
}

function findIntercalatedExpressionAhead(context: CorrectionContext | undefined): string | null {
  const afterCorr = context?.afterCorrected;
  if (!afterCorr) {
    return null;
  }
  const single = matchIntercalatedOneWord(afterCorr);
  if (single) {
    return single;
  }
  const twoWords = /^\s*([\p{L}]+[ \t]+[\p{L}]+),/u
    .exec(afterCorr)?.[1]
    ?.replace(/\s+/g, ' ')
    .toLowerCase();
  return twoWords && INTERCALATED_PHRASES.has(twoWords) ? twoWords : null;
}

function matchPhraseOrWord(
  twoWords: string,
  oneWord: string,
  phrases: ReadonlySet<string>,
  words: ReadonlySet<string>
): string | null {
  if (phrases.has(twoWords)) {
    return twoWords;
  }
  if (words.has(oneWord)) {
    return oneWord;
  }
  return null;
}

function describeCommaBeforeNextElement(context: CorrectionContext | undefined): string | null {
  const intercalated = findIntercalatedExpressionAhead(context);
  if (intercalated) {
    return `Deve haver vírgula para isolar a expressão intercalada "${intercalated}" na frase.`;
  }

  const afterText = context?.afterCorrected ?? context?.afterOriginal;
  const nextTwo = extractLeadingTwoWords(afterText).toLowerCase();
  const nextOne = extractLeadingWord(afterText).toLowerCase();

  const adversative = matchPhraseOrWord(nextTwo, nextOne, ADVERSATIVE_PHRASES, ADVERSATIVE_WORDS);
  if (adversative) {
    return `Deve haver vírgula antes de "${adversative}" porque, neste caso, indica oposição.`;
  }
  const conclusive = matchPhraseOrWord(nextTwo, nextOne, CONCLUSIVE_PHRASES, CONCLUSIVE_WORDS);
  if (conclusive) {
    return `Deve haver vírgula antes de "${conclusive}" porque introduz uma conclusão.`;
  }
  if (EXPLANATORY_PHRASES.has(nextTwo)) {
    return `Deve haver vírgula antes de "${nextTwo}" por introduzir uma expressão explicativa.`;
  }
  const explanatory = matchPhraseOrWord(
    nextTwo,
    nextOne,
    EXPLANATORY_CLAUSE_PHRASES,
    EXPLANATORY_WORDS
  );
  if (explanatory) {
    return `Deve haver vírgula antes de "${explanatory}" porque introduz uma explicação ou justificativa.`;
  }
  return null;
}

function isClosingIntercalatedComma(
  corrCore: string,
  context: CorrectionContext | undefined
): boolean {
  const beforeCorr = context?.beforeCorrected;
  if (!beforeCorr || !/,\s*(?:[\p{L}]+\s+)?$/u.test(beforeCorr)) {
    return false;
  }
  const lower = corrCore.toLowerCase();
  return INTERCALATED_WORDS.has(lower) || lower.endsWith('mente');
}

function isGreetingBeforeComma(origCore: string, context: CorrectionContext | undefined): boolean {
  const lower = origCore.toLowerCase();
  if (GREETING_WORDS.has(lower)) {
    return true;
  }
  const combined = `${context?.beforeOriginal ?? ''}${origCore}`;
  return GREETING_END_PATTERN.test(combined);
}

function isTitleCaseWord(word: string): boolean {
  if (word.length < 2) {
    return false;
  }
  const first = word[0] ?? '';
  const rest = word.slice(1);
  return (
    first === first.toUpperCase() && first !== first.toLowerCase() && rest === rest.toLowerCase()
  );
}

function isVocativeBeforeComma(origCore: string, context: CorrectionContext | undefined): boolean {
  if (VOCATIVE_WORDS.has(origCore.toLowerCase())) {
    return true;
  }
  const beforeCorr = context?.beforeCorrected ?? context?.beforeOriginal ?? '';
  return (
    isTitleCaseWord(origCore) && /(?:oi|ol[aá]|bom dia|boa tarde|boa noite),\s*$/iu.test(beforeCorr)
  );
}

function describeSentenceStartComma(
  origCore: string,
  context: CorrectionContext | undefined
): string | null {
  const clausePrefix = extractCurrentClausePrefix(context?.beforeOriginal);
  const fullClause = clausePrefix.length > 0 ? `${clausePrefix} ${origCore}` : origCore;
  const words = fullClause.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0 || words.length > 6) {
    return null;
  }
  const firstWord = (words[0] ?? '').toLowerCase();
  if (SUBORDINATE_STARTERS.has(firstWord)) {
    return 'Deve haver vírgula após oração subordinada ou expressão deslocada no início da frase.';
  }
  if (INTRODUCTORY_ADVERBIALS.has(firstWord) || firstWord.endsWith('mente')) {
    return 'Deve haver vírgula após adjunto adverbial ou expressão introdutória no início da frase.';
  }
  return null;
}

function describeAddedComma(corrCore: string, context: CorrectionContext | undefined): string {
  const beforeNext = describeCommaBeforeNextElement(context);
  if (beforeNext) {
    return beforeNext;
  }
  if (isClosingIntercalatedComma(corrCore, context)) {
    return 'Deve haver vírgula para fechar o isolamento da expressão intercalada na frase.';
  }
  if (isGreetingBeforeComma(corrCore, context)) {
    return 'Deve haver vírgula após a saudação para separá-la do vocativo ou da mensagem.';
  }
  if (isVocativeBeforeComma(corrCore, context)) {
    return 'Deve haver vírgula para isolar o vocativo (chamamento direto ao interlocutor).';
  }
  const sentenceStart = describeSentenceStartComma(corrCore, context);
  if (sentenceStart) {
    return sentenceStart;
  }
  if (context?.afterOriginal && ENUMERATION_AHEAD_PATTERN.test(context.afterOriginal)) {
    return 'Deve haver vírgula para separar itens de uma enumeração.';
  }
  return 'Deve haver vírgula neste ponto para separar corretamente termos ou orações da frase.';
}

function describeAddedPunctuation(
  corrPunct: string,
  corrCore: string,
  context: CorrectionContext | undefined
): string {
  if (corrPunct === ',') {
    return describeAddedComma(corrCore, context);
  }
  if (corrPunct === '.') {
    return 'Frases declarativas devem ser encerradas com ponto final.';
  }
  if (corrPunct === '?') {
    return 'Perguntas diretas devem ser encerradas com ponto de interrogação.';
  }
  if (corrPunct === '!') {
    return 'Frases exclamativas ou enfáticas terminam com ponto de exclamação.';
  }
  if (corrPunct === ':') {
    return 'Usa-se dois-pontos para introduzir explicação, citação ou enumeração.';
  }
  if (corrPunct === ';') {
    return 'Usa-se ponto e vírgula para separar orações coordenadas ou itens extensos.';
  }
  return `A estrutura da frase exige ${describePunctuationToken(corrPunct)} neste ponto.`;
}

function describeRemovedPunctuation(
  origPunct: string,
  context: CorrectionContext | undefined
): string {
  if (origPunct === ',') {
    const nextWord = extractLeadingWord(context?.afterOriginal).toLowerCase();
    if (nextWord === 'e') {
      return 'Em enumerações simples, não se usa vírgula antes da conjunção "e".';
    }
    return 'Não se usa vírgula separando termos ligados diretamente na oração (como sujeito e verbo).';
  }
  if (origPunct.length >= 2 && new Set(origPunct).size === 1) {
    return 'Sinais de pontuação não devem ser repetidos em sequência.';
  }
  return `O uso de ${describePunctuationToken(origPunct)} não se aplica à estrutura deste trecho.`;
}

const SWAPPED_TARGET_PUNCTUATION_RULES: Readonly<Record<string, string>> = {
  '?': 'Por se tratar de uma pergunta direta, a frase deve terminar com ponto de interrogação.',
  '.': 'Usa-se ponto final para encerrar o período em vez da pontuação anterior.',
  ':': 'Usa-se dois-pontos para anunciar a explicação ou lista a seguir.',
  ',': 'Usa-se vírgula para marcar pausa breve sem encerrar o período.',
};

function describeSwappedPunctuation(
  origPunct: string,
  corrPunct: string,
  context: CorrectionContext | undefined
): string {
  if (origPunct === ',' && corrPunct === ';') {
    const nextWord = extractLeadingWord(context?.afterOriginal).toLowerCase();
    return SEMICOLON_CONJUNCTIONS.has(nextWord)
      ? `Usa-se ponto e vírgula antes de "${nextWord}" para marcar pausa maior entre orações coordenadas.`
      : 'Usa-se ponto e vírgula para separar orações independentes com pausa mais forte que a vírgula.';
  }
  if (origPunct.length > corrPunct.length && new Set(origPunct).size === 1) {
    return 'Sinais de pontuação não devem ser repetidos em sequência.';
  }
  return (
    SWAPPED_TARGET_PUNCTUATION_RULES[corrPunct] ??
    `A pontuação adequada à estrutura deste trecho é ${describePunctuationToken(corrPunct)}, e não ${describePunctuationToken(origPunct)}.`
  );
}

function describePunctuationRule(
  origPunct: string,
  corrPunct: string,
  corrCore: string,
  context: CorrectionContext | undefined
): string | null {
  if (origPunct === corrPunct) {
    return null;
  }
  if (origPunct.length === 0) {
    return describeAddedPunctuation(corrPunct, corrCore, context);
  }
  if (corrPunct.length === 0) {
    return describeRemovedPunctuation(origPunct, context);
  }
  return describeSwappedPunctuation(origPunct, corrPunct, context);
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

function isAdjacentDuplicateRemoval(
  origCore: string,
  context: CorrectionContext | undefined
): boolean {
  const token = origCore.trim().toLowerCase();
  if (token.length === 0 || token.includes(' ')) {
    return false;
  }
  const prevWord = extractTrailingWord(context?.beforeOriginal).toLowerCase();
  const nextWord = extractLeadingWord(context?.afterOriginal).toLowerCase();
  return token === prevWord || token === nextWord;
}

function describeCaseChange(
  origCore: string,
  corrCore: string,
  context: CorrectionContext | undefined
): string {
  if (isFirstLetterCapitalized(origCore, corrCore)) {
    const before = context?.beforeOriginal;
    if (before === undefined || SENTENCE_BOUNDARY_END_PATTERN.test(before)) {
      return 'A primeira palavra da frase deve iniciar com letra maiúscula.';
    }
    return 'Inícios de frase e nomes próprios devem iniciar com letra maiúscula.';
  }
  if (origCore !== origCore.toLowerCase() && corrCore === corrCore.toLowerCase()) {
    return 'Palavras comuns no meio da frase devem ser escritas com letra minúscula.';
  }
  return 'O uso de maiúsculas e minúsculas deve seguir a norma para início de frase e nomes próprios.';
}

function stripTildeOnly(value: string): string {
  return value.replace(/[ãÃ]/g, 'a').replace(/[õÕ]/g, 'o');
}

function stripCedillaOnly(value: string): string {
  return value.replace(/[çÇ]/g, 'c');
}

function countDiacriticMarks(value: string): number {
  const matches = value.normalize('NFD').match(COMBINING_MARKS_PATTERN);
  return matches ? matches.length : 0;
}

function describeDiacriticChange(origCore: string, corrCore: string): string {
  const caseChanged = stripDiacritics(origCore) !== stripDiacritics(corrCore);
  if (caseChanged) {
    return 'A frase deve iniciar com letra maiúscula e a palavra exige acento gráfico pela regra de tonicidade.';
  }
  if (countDiacriticMarks(origCore) > countDiacriticMarks(corrCore)) {
    return 'Esta palavra não leva acento gráfico conforme as regras atuais de acentuação do português.';
  }
  if (stripTildeOnly(origCore).toLowerCase() === stripTildeOnly(corrCore).toLowerCase()) {
    return 'Usa-se o til para indicar a nasalização da vogal conforme a norma ortográfica.';
  }
  if (stripCedillaOnly(origCore).toLowerCase() === stripCedillaOnly(corrCore).toLowerCase()) {
    return 'Usa-se cedilha ("ç") antes de "a", "o" ou "u" para representar o som de "s".';
  }
  return 'A palavra exige acento gráfico conforme as regras de acentuação tônica do português.';
}

const ENCLISIS_TO_PROCLISIS_PATTERN = /^([\p{L}]+)-(se|me|te|nos|lhe|lhes|o|a|os|as)$/iu;

function isEnclisisToProclisis(origLower: string, corrLower: string): boolean {
  const match = ENCLISIS_TO_PROCLISIS_PATTERN.exec(origLower);
  if (!match?.[1] || !match[2]) {
    return false;
  }
  return corrLower === `${match[2]} ${match[1]}`;
}

function isHyphenRemovalByOrthographicAgreement(origLower: string, corrLower: string): boolean {
  if (!origLower.includes('-') || corrLower.includes('-')) {
    return false;
  }
  return origLower.replace(/-/g, '') === corrLower || origLower.replace(/-/g, ' ') === corrLower;
}

const ASSISTIR_ARTICLES = new Set(['o', 'os']);
const ASSISTIR_PREPOSED = new Set(['ao', 'aos']);
const PREFERIR_PREPOSITIONS = new Set(['a', 'ao', 'à']);

function isAssistirRegencyChange(origLower: string, corrLower: string, prevWord: string): boolean {
  return (
    prevWord.startsWith('assist') &&
    ASSISTIR_ARTICLES.has(origLower) &&
    ASSISTIR_PREPOSED.has(corrLower)
  );
}

function describeContextualRegencyChange(
  origLower: string,
  corrLower: string,
  context: CorrectionContext | undefined
): string | null {
  const prevWord = extractTrailingWord(context?.beforeOriginal).toLowerCase();
  if (origLower === 'em' && corrLower.length === 0 && prevWord.startsWith('implic')) {
    return 'O verbo "implicar" no sentido de acarretar é transitivo direto e não exige a preposição "em".';
  }
  if (isAssistirRegencyChange(origLower, corrLower, prevWord)) {
    return 'O verbo "assistir" no sentido de ver ou presenciar exige a preposição "a" ("ao").';
  }
  if (origLower.startsWith('do que') && PREFERIR_PREPOSITIONS.has(corrLower)) {
    return 'O verbo "preferir" exige a preposição "a" ("preferir uma coisa a outra"), e não "do que".';
  }
  return null;
}

function describeSpecialRuleMatch(
  origLower: string,
  corrLower: string,
  context: CorrectionContext | undefined
): string | null {
  const regencyRule = describeContextualRegencyChange(origLower, corrLower, context);
  if (regencyRule) {
    return regencyRule;
  }
  const pairRule = SPECIFIC_WORD_PAIR_RULES[`${origLower}->${corrLower}`];
  if (pairRule) {
    return pairRule;
  }
  if (isEnclisisToProclisis(origLower, corrLower)) {
    return 'Palavra atrativa anterior (como pronome relativo ou advérbio negativo) exige próclise.';
  }
  if (isHyphenRemovalByOrthographicAgreement(origLower, corrLower)) {
    return 'Pelo Acordo Ortográfico vigente, esta palavra ou locução grafa-se sem hífen.';
  }
  return null;
}

function isSimplePluralChange(origLower: string, corrLower: string): boolean {
  if (origLower.length < 2 || corrLower.length < 2) {
    return false;
  }
  return (
    corrLower === `${origLower}s` ||
    origLower === `${corrLower}s` ||
    corrLower === `${origLower}es` ||
    origLower === `${corrLower}es`
  );
}

function describeEmptyEdgeWordChange(
  origCore: string,
  corrCore: string,
  context: CorrectionContext | undefined
): string | null {
  if (corrCore.length === 0) {
    return isAdjacentDuplicateRemoval(origCore, context)
      ? 'Palavra repetida em sequência sem função enfática; mantenha apenas uma ocorrência.'
      : 'Trecho redundante ou desnecessário para a construção da frase.';
  }
  if (origCore.length === 0) {
    return PREPOSITION_WORDS.has(corrCore.toLowerCase())
      ? 'A regência da frase exige a preposição ausente para ligar corretamente os termos.'
      : 'Falta um termo necessário para completar a estrutura sintática da frase.';
  }
  if (isRepeatedWordRemoval(origCore, corrCore)) {
    return 'Palavra repetida em sequência sem função enfática; mantenha apenas uma ocorrência.';
  }
  return null;
}

function describeCoreWordChange(
  origCore: string,
  corrCore: string,
  context: CorrectionContext | undefined
): string {
  const origLower = origCore.toLowerCase();
  const corrLower = corrCore.toLowerCase();
  const specialRule = describeSpecialRuleMatch(origLower, corrLower, context);
  if (specialRule) {
    return specialRule;
  }

  const edgeRule = describeEmptyEdgeWordChange(origCore, corrCore, context);
  if (edgeRule) {
    return edgeRule;
  }

  if (origLower === corrLower) {
    return describeCaseChange(origCore, corrCore, context);
  }
  if (stripDiacritics(origLower) === stripDiacritics(corrLower)) {
    return describeDiacriticChange(origCore, corrCore);
  }
  if (isSimplePluralChange(origLower, corrLower)) {
    return 'O termo deve concordar em número (singular ou plural) com os demais elementos da frase.';
  }
  return origCore.includes(' ') || corrCore.includes(' ')
    ? 'Os termos devem respeitar as regras de concordância, regência ou estrutura da norma culta.'
    : 'A grafia ou flexão da palavra deve seguir a norma ortográfica e gramatical do português.';
}

function combineCoreAndPunctuation(coreDesc: string, punctDesc: string): string {
  return `${stripTrailingPeriod(coreDesc)}; ${lowercaseFirst(punctDesc)}`;
}

export function describeTextCorrection(
  originalExcerpt: string,
  correctedExcerpt: string,
  context?: CorrectionContext
): string {
  const whitespaceDesc = describeWhitespaceChange(originalExcerpt, correctedExcerpt);
  if (whitespaceDesc) {
    return whitespaceDesc;
  }

  const orig = splitBoundaryPunctuation(originalExcerpt);
  const corr = splitBoundaryPunctuation(correctedExcerpt);
  const trailRule = describePunctuationRule(orig.trail, corr.trail, corr.core, context);
  const leadRule = describePunctuationRule(orig.lead, corr.lead, corr.core, context);

  if (orig.core === corr.core) {
    return trailRule ?? leadRule ?? 'A pontuação deve acompanhar a estrutura sintática da frase.';
  }

  const coreDesc = describeCoreWordChange(orig.core, corr.core, context);
  if (trailRule) {
    return combineCoreAndPunctuation(coreDesc, trailRule);
  }
  if (leadRule) {
    return combineCoreAndPunctuation(coreDesc, leadRule);
  }
  return coreDesc;
}

export function truncateExcerpt(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`;
}
