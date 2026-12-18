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
});
