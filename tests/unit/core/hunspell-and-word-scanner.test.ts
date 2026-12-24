import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HunspellChecker } from '@/core/spellcheck/hunspell-checker';
import {
  findLocalTypographyAndCaseIssues,
  findLocalWritingIssues,
} from '@/core/spellcheck/local-grammar-rules';
import { findMisspelledWordSpans } from '@/core/spellcheck/word-scanner';

const MINI_AFF = `
SET UTF-8
FLAG UTF-8
FORBIDDENWORD ý
BREAK ^pós-
SFX B Y 1
SFX B 0 s [^s]
PFX U Y 1
PFX U 0 re .
`;

const MINI_DIC = `6
casa/B
analisar/U
teste/B
proibido/ý
venda/B
sistema/B
`;

describe('HunspellChecker e word-scanner (offline pt-BR)', () => {
  it('aplica busca reversa de sufixos, prefixos, cross-product, FORBIDDENWORD e BREAK', () => {
    const checker = new HunspellChecker(MINI_AFF, MINI_DIC);

    expect(checker.isWordCorrect('casa')).toBe(true);
    expect(checker.isWordCorrect('casas')).toBe(true);
    expect(checker.isWordCorrect('reanalisar')).toBe(true);
    expect(checker.isWordCorrect('pós-venda')).toBe(true);
    expect(checker.isWordCorrect('proibido')).toBe(false);
    expect(checker.isWordCorrect('corrije')).toBe(false);
    expect(checker.isWordCorrect('WhatsApp')).toBe(true);
  });

  it('localiza exatamente spans de palavras erradas ignorando URLs, e-mails, siglas, números e nomes próprios no meio da frase', () => {
    const checker = new HunspellChecker(MINI_AFF, MINI_DIC);
    const text =
      'Acesse https://exemplo.com/corrije ou fale com Rodrigo na Supri sobre o PDF em R$ 208: o sistema tem errro e falhha.';
    const spans = findMisspelledWordSpans(text, checker);
    const flaggedWords = spans.map((s) => text.slice(s.start, s.end));

    expect(flaggedWords).toContain('errro');
    expect(flaggedWords).toContain('falhha');
    expect(flaggedWords).not.toContain('Rodrigo');
    expect(flaggedWords).not.toContain('Supri');
    expect(flaggedWords).not.toContain('PDF');
    expect(flaggedWords).not.toContain('208');
    expect(flaggedWords).not.toContain('corrije');
  });

  it('valida o dicionário oficial VERO pt-BR (dictionary-pt) em frases reais sem falsos positivos na mensagem correta', () => {
    const dictDir = path.resolve(import.meta.dirname, '../../../node_modules/dictionary-pt');
    const aff = fs.readFileSync(path.join(dictDir, 'index.aff'), 'utf8');
    const dic = fs.readFileSync(path.join(dictDir, 'index.dic'), 'utf8');
    const checker = new HunspellChecker(aff, dic);

    const correctMessage =
      'Fernando, analisei sua impressora e o problema são os cartuchos. O colorido vazou muita tinta e molhou os contatos eletrônicos do próprio cartucho e da placa do carro. Por sorte, não fechou curto em nada; além disso, o cartucho preto está ressecado e também deve ser substituído. Caso aprove, os dois cartuchos novos e originais ficam em R$ 208.';
    expect(findLocalWritingIssues(correctMessage, checker)).toEqual([]);

    const serviceOrderMessage =
      'Troca da placa do motor, troca do cilindro e reset do contador. Prazo de entrega de 5 a 7 dias, pois é necessário encomendar.';
    expect(findLocalWritingIssues(serviceOrderMessage, checker)).toEqual([]);

    const typoMessage = 'Ese e um teste do correto ortograficu, o obijetivu e nao funciuna.';
    const spans = findMisspelledWordSpans(typoMessage, checker);
    const flagged = spans.map((s) => typoMessage.slice(s.start, s.end));

    expect(flagged).toContain('ortograficu');
    expect(flagged).toContain('obijetivu');
    expect(flagged).toContain('nao');
    expect(flagged).toContain('funciuna');

    // Frase real com ortografia, concordância, acento e inicial minúscula -> detectado 100% offline
    const whatsappSample = 'testando essa josa nos vai tudo amanha junto.';
    const whatsappIssues = findLocalWritingIssues(whatsappSample, checker).map((s) =>
      whatsappSample.slice(s.start, s.end)
    );
    expect(whatsappIssues).toEqual(['testando', 'josa', 'nos vai', 'amanha']);
  });

  it('detecta offline espaços extras, pontuação, concordância, vírgulas estruturais e acentos frequentes', () => {
    const sample = 'testando  isso ,aqui e o o teste..';
    const localIssues = findLocalTypographyAndCaseIssues(sample);
    const slices = localIssues.map((s) => sample.slice(s.start, s.end));

    expect(slices).toContain('testando');
    expect(slices).toContain('  ');
    expect(slices).toContain(' ,');
    expect(slices).toContain('o o');
    expect(slices).toContain('..');

    const grammarSample =
      'Segundo meus testes a gente vamos para mim fazer o numero sem duvida mas funciona.';
    const grammarSlices = findLocalTypographyAndCaseIssues(grammarSample).map((s) =>
      grammarSample.slice(s.start, s.end)
    );
    expect(grammarSlices).toContain('Segundo meus testes');
    expect(grammarSlices).toContain('a gente vamos');
    expect(grammarSlices).toContain('para mim fazer');
    expect(grammarSlices).toContain('numero');
    expect(grammarSlices).toContain('duvida');
    expect(grammarSlices).toContain('mas');

    const miniChecker = new HunspellChecker(MINI_AFF, MINI_DIC);
    const combinedText = 'casa  errro';
    const combined = findLocalWritingIssues(combinedText, miniChecker);
    expect(combined.map((s) => combinedText.slice(s.start, s.end))).toEqual([
      'casa',
      '  ',
      'errro',
    ]);
    expect(combined.map((s) => s.description)).toEqual([
      'A primeira palavra da frase ou após pontuação final deve iniciar com letra maiúscula.',
      'Entre palavras deve haver apenas um espaço simples.',
      'Palavra não reconhecida na ortografia oficial do português; verifique a grafia ou acentuação.',
    ]);
    expect(combined[0]?.suggestion).toBe('Casa');
    expect(combined[1]?.suggestion).toBe(' ');
    expect(combined[2]?.suggestion).toBeUndefined();

    // Regra específica de acentuação sobrescreve descrição genérica de ortografia no mesmo span
    const accentAndCaseText = 'corrije o numero amanha';
    const accentAndCase = findLocalWritingIssues(accentAndCaseText, miniChecker);
    const bySlice = new Map(
      accentAndCase.map((s) => [accentAndCaseText.slice(s.start, s.end), s] as const)
    );
    expect(bySlice.get('corrije')?.description).toBe(
      'A frase deve iniciar com letra maiúscula e a grafia da palavra precisa seguir a norma ortográfica.'
    );
    expect(bySlice.get('corrije')?.suggestion).toBeUndefined();
    expect(bySlice.get('numero')?.description).toBe(
      'Todas as palavras proparoxítonas levam acento gráfico na antepenúltima sílaba.'
    );
    expect(bySlice.get('numero')?.suggestion).toBe('número');
    expect(bySlice.get('amanha')?.description).toBe(
      'Usa-se o til em "amanhã" para marcar a nasalização da vogal final.'
    );
    expect(bySlice.get('amanha')?.suggestion).toBe('amanhã');
  });

  it('explica a regra de oposição na vírgula antes de "mas" e regras específicas offline', () => {
    const oppositionSample = 'Aceito mas não concordo com você.';
    const oppositionIssues = findLocalTypographyAndCaseIssues(oppositionSample);
    expect(oppositionIssues).toHaveLength(1);
    const first = oppositionIssues[0];
    expect(first).toBeDefined();
    expect(oppositionSample.slice(first?.start ?? 0, first?.end ?? 0)).toBe('mas');
    expect(first?.description).toBe(
      'Deve haver vírgula antes de "mas" porque, neste caso, indica oposição.'
    );

    const specificRulesSample = 'Houveram problemas e fazem 2 anos sem o conteudo.';
    const specificIssues = findLocalTypographyAndCaseIssues(specificRulesSample);
    const descriptions = specificIssues.map((i) => i.description);
    expect(descriptions).toContain(
      'O verbo "haver" no sentido de existir é impessoal e permanece sempre no singular ("houve", "havia").'
    );
    expect(descriptions).toContain(
      'O verbo "fazer" indicando tempo decorrido é impessoal e fica sempre no singular ("faz").'
    );
    expect(descriptions).toContain(
      'A vogal "u" tônica em hiato, sozinha na sílaba, leva acento agudo ("conteúdo").'
    );
  });

  it('cobre gabarito completo de regras locais determinísticas com zero falsos positivos em estrangeirismos, siglas, URLs e exceções', () => {
    const dictDir = path.resolve(import.meta.dirname, '../../../node_modules/dictionary-pt');
    const aff = fs.readFileSync(path.join(dictDir, 'index.aff'), 'utf8');
    const dic = fs.readFileSync(path.join(dictDir, 'index.dic'), 'utf8');
    const checker = new HunspellChecker(aff, dic);

    const textWithErrors = [
      'Olá pessoal,',
      '',
      'Fazem seis meses que começamos. Antes disso, haviam reuniões demais e muitos relatóios preenchidos à mão. A equipe andava meia sobrecarregada. Devido a falta de um fluxo claro, era um mal hábito.',
      '',
      'O software, que conecta-se ao calendário, traz um dashboard simples. A mudança implicou em um investimento de R$ 1.250,00.',
      '',
      'Em relação as metas, temos clareza sobre a pasta aonde os arquivos ficam salvos. Algumas pessoas preferem o e-mail do que o chat. Se você quer entender o por que de cada mudança, vale assistir o vídeo. Isso ajuda no dia-a-dia e evita que boas idéias se percam.',
      '',
      'Daqui há duas semanas, faremos uma seção de treinamento sobre o porjeto, das 14h às 15h30. O intuíto é analizar sugestões, ajustar a infra-estrutura e propor uma auto-avaliação. À pedido de colegas, ficará disponível à partir de janeiro. Segue anexo as planilhas. Não vamos paralizar, mas precisa-se de voluntários. Por favor, não esqueça-se de preencher até sexta-feira ou consulte https://example.com/guias/revisao-automatica.',
    ].join('\n');

    const detected = findLocalWritingIssues(textWithErrors, checker);
    const excerpts = detected.map((s) => textWithErrors.slice(s.start, s.end));

    expect(excerpts).toContain('Olá');
    expect(excerpts).toContain('Fazem seis meses');
    expect(excerpts).toContain('haviam reuniões');
    expect(excerpts).toContain('relatóios');
    expect(excerpts).toContain('meia');
    expect(excerpts).toContain('mal');
    expect(excerpts).toContain('conecta-se');
    expect(excerpts).toContain('aonde');
    expect(excerpts).toContain('do que');
    expect(excerpts).toContain('por que');
    expect(excerpts).toContain('dia-a-dia');
    expect(excerpts).toContain('idéias');
    expect(excerpts).toContain('há');
    expect(excerpts).toContain('seção');
    expect(excerpts).toContain('porjeto');
    expect(excerpts).toContain('intuíto');
    expect(excerpts).toContain('analizar');
    expect(excerpts).toContain('infra-estrutura');
    expect(excerpts).toContain('auto-avaliação');
    expect(excerpts).toContain('À');
    expect(excerpts).toContain('à');
    expect(excerpts).toContain('Segue anexo as');
    expect(excerpts).toContain('paralizar');
    expect(excerpts).toContain('esqueça-se');
    // Jamais acusar dashboard, precisa-se de voluntários, à mão, às 15h30 ou a URL
    expect(excerpts).not.toContain('dashboard');
    expect(excerpts).not.toContain('precisa-se');
    expect(excerpts).not.toContain('revisao-automatica');

    // Texto limpo contendo todos os 10 grupos de falsos positivos esperados deve retornar 0 erros
    const cleanExpectedNoFalsePositives = [
      'Olá, pessoal,',
      '',
      'Faz seis meses que começamos a rever a nossa forma de trabalhar, e chegou a hora de compartilhar os resultados. Antes disso, havia reuniões demais, mensagens espalhadas e muitos relatórios preenchidos à mão. A equipe de atendimento andava meio sobrecarregada. Quase ninguém conseguia planejar antecipadamente a semana. Devido à falta de um fluxo claro, cada área criava sua própria planilha, o que aumentava o retrabalho. Era um mau hábito que precisávamos abandonar.',
      '',
      'Depois de várias semanas de testes com voluntários de três áreas diferentes, decidimos adotar uma nova plataforma. O software, que se conecta ao nosso calendário, traz um dashboard simples, mas muito poderoso. O chat e a agenda agora foram integrados em uma única tela, que funciona como um elo de ligação entre os times. Na prática, eliminam-se várias etapas manuais. Hoje, um deploy é liberado em poucas horas, com exceção dos casos que envolvem a LGPD. A mudança implicou um investimento de R$ 1.250,00 por equipe, valor que deve ser recuperado até março.',
      '',
      'Em relação às metas do trimestre, o tempo caiu 15%, e o feedback dos participantes foi muito positivo. Algumas pessoas ainda preferem o e-mail ao chat, e tudo bem. Se você quer entender o porquê de cada mudança, vale assistir ao vídeo gravado pela Marina Costa, nossa gerente de TI. Agora se criam tarefas direto das conversas, o que ajuda no dia a dia e evita que boas ideias se percam.',
      '',
      'Daqui a duas semanas, faremos uma sessão de treinamento sobre o projeto, das 14h às 15h30. O intuito é analisar sugestões, ajustar a infraestrutura e propor uma autoavaliação a cada time. A pedido de vários colegas, o material de apoio será gratuito e ficará disponível a partir de janeiro. Seguem anexas as planilhas com o cronograma. Não vamos paralisar as atividades, mas precisa-se de voluntários para acompanhar a migração. Por favor, não se esqueça de preencher o formulário até sexta-feira. Caso tenha alguma dúvida, participe do plantão de suporte ao meio-dia e meia ou consulte o guia em https://example.com/guias/revisao-automatica.',
      '',
      'Queremos deixar claro aonde pretendemos chegar: um ambiente em que os times têm autonomia e sobra tempo para o descanso e o entretenimento. Há meses ouvimos esse pedido, enquanto o almoço esquentava no micro-ondas. Sugestões continuam muito bem-vindas.',
    ].join('\n');

    expect(findLocalWritingIssues(cleanExpectedNoFalsePositives, checker)).toEqual([]);
  });
});
