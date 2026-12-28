import { describe, expect, it } from 'vitest';
import { describeTextCorrection } from '@/core/text/correction-describer';
import { resolveIssueDisplayDiff } from '@/core/text/issue-display';
import {
  computeCorrectedSpansFromDiff,
  computeErrorSpansFromDiff,
  computeTextDiffHunks,
} from '@/core/text/text-diff-hunks';

function applyHunks(original: string, hunks: ReturnType<typeof computeTextDiffHunks>): string {
  let result = original;
  for (let i = hunks.length - 1; i >= 0; i -= 1) {
    const h = hunks[i];
    if (!h) {
      continue;
    }
    result = `${result.slice(0, h.start)}${h.replacement}${result.slice(h.end)}`;
  }
  return result;
}

describe('computeTextDiffHunks', () => {
  it('retorna lista vazia para textos idênticos', () => {
    expect(computeTextDiffHunks('Tudo certo.', 'Tudo certo.')).toEqual([]);
  });

  it('gera hunks localizados preservando trechos intermediários intactos', () => {
    const original = 'Nos gosta de negrito e fui amanha';
    const corrected = 'Nós gostamos de negrito e fui amanhã.';
    const hunks = computeTextDiffHunks(original, corrected);

    expect(hunks.length).toBeGreaterThanOrEqual(2);
    expect(applyHunks(original, hunks)).toBe(corrected);
    // O trecho "negrito" não deve ser incluído em nenhum hunk
    const negritoStart = original.indexOf('negrito');
    const negritoEnd = negritoStart + 'negrito'.length;
    for (const h of hunks) {
      expect(h.end <= negritoStart || h.start >= negritoEnd).toBe(true);
    }
  });

  it('reconstrói exatamente textos multiparágrafos preservando quebras de linha', () => {
    const original = 'Primeiro paragrafo\n\nSegundo paragrafo com erro.';
    const corrected = 'Primeiro parágrafo.\n\nSegundo parágrafo com erro.';
    const hunks = computeTextDiffHunks(original, corrected);
    expect(applyHunks(original, hunks)).toBe(corrected);
  });

  it('gera hunks precisos para inserção e remoção exclusiva de vírgulas e pontuação', () => {
    const original = 'O sistema, parou ontem mas ja voltou';
    const corrected = 'O sistema parou ontem, mas já voltou.';
    const hunks = computeTextDiffHunks(original, corrected);
    expect(hunks.some((h) => h.replacement === '')).toBe(true);
    expect(applyHunks(original, hunks)).toBe(corrected);
  });

  it('mapeia todos os erros (concordância, vírgula, ortografia, espaços) e trechos corrigidos para marca-texto', () => {
    const original = 'testando essa josa nos vai tudo amanha junto.';
    const corrected = 'Testando essa joça, nós vamos todos amanhã juntos.';

    const errorSpans = computeErrorSpansFromDiff(original, corrected);
    const errorWords = errorSpans.map((s) => original.slice(s.start, s.end));
    expect(errorWords).toEqual(['testando', 'josa', 'nos', 'vai', 'tudo', 'amanha', 'junto']);

    const correctedSpans = computeCorrectedSpansFromDiff(original, corrected);
    const highlighted = correctedSpans.map((s) => corrected.slice(s.start, s.end));
    expect(highlighted).toContain('Testando');
    expect(highlighted).toContain('joça,');
    expect(highlighted).toContain('nós');
    expect(highlighted).toContain('vamos');
    expect(highlighted).toContain('todos');
    expect(highlighted).toContain('amanhã');
    expect(highlighted).toContain('juntos');
    expect(highlighted).not.toContain('essa');

    // Inserção pura de vírgula ancora na palavra imediatamente anterior
    const commaOrig = 'Segundo meus testes a extensão funciona.';
    const commaCorr = 'Segundo meus testes, a extensão funciona.';
    const commaErrors = computeErrorSpansFromDiff(commaOrig, commaCorr);
    expect(commaErrors.map((s) => commaOrig.slice(s.start, s.end))).toEqual(['testes']);
  });

  it('expande pontuação substituída/removida e mantém paridade exata no caso real de ponto e vírgula e vírgulas', () => {
    const original =
      'A solução mais barata seria instalar 2 cartuchos paralelos, porém, não recomendamos a utilização de insumos paralelos e consequentimente não os vendemos.';
    const corrected =
      'A solução mais barata seria instalar 2 cartuchos paralelos; porém, não recomendamos a utilização de insumos paralelos e, consequentemente, não os vendemos.';

    const errorSpans = computeErrorSpansFromDiff(original, corrected);
    expect(errorSpans.map((s) => original.slice(s.start, s.end))).toEqual([
      'paralelos,',
      'e',
      'consequentimente',
    ]);

    const correctedSpans = computeCorrectedSpansFromDiff(original, corrected);
    expect(correctedSpans.map((s) => corrected.slice(s.start, s.end))).toEqual([
      'paralelos;',
      'e,',
      'consequentemente,',
    ]);

    // Remoção de vírgula proibida ancora na palavra anterior com a vírgula visível
    const badCommaOrig = 'O sistema, parou ontem.';
    const badCommaCorr = 'O sistema parou ontem.';
    const badCommaErrors = computeErrorSpansFromDiff(badCommaOrig, badCommaCorr);
    expect(badCommaErrors.map((s) => badCommaOrig.slice(s.start, s.end))).toEqual(['sistema,']);
  });

  it('mantém precisão por linha e recorte de prefixo/sufixo em textos longos acima de 280 tokens', () => {
    const filler = 'Esta frase longa está escrita corretamente sem nenhum problema. ';
    const p1Orig = `Inicio com corrije. ${filler.repeat(20).trim()}`;
    const p1Corr = `Início com corrige. ${filler.repeat(20).trim()}`;
    const p2Orig = `${filler.repeat(20).trim()} Fim com obijetivu.`;
    const p2Corr = `${filler.repeat(20).trim()} Fim com objetivo.`;

    const fullOrig = `${p1Orig}\n\n${p2Orig}`;
    const fullCorr = `${p1Corr}\n\n${p2Corr}`;

    const errorSpans = computeErrorSpansFromDiff(fullOrig, fullCorr);
    expect(errorSpans.map((s) => fullOrig.slice(s.start, s.end))).toEqual([
      'Inicio',
      'corrije',
      'obijetivu',
    ]);
  });

  it('gera descrições voltadas à regra e sugestões exatas para cada categoria de correção', () => {
    const cases: ReadonlyArray<{
      readonly original: string;
      readonly corrected: string;
      readonly expected: ReadonlyArray<{
        readonly excerpt: string;
        readonly description: string;
        readonly suggestion: string;
      }>;
    }> = [
      {
        original: 'Aceito mas não concordo com você.',
        corrected: 'Aceito, mas não concordo com você.',
        expected: [
          {
            excerpt: 'Aceito',
            description: 'Deve haver vírgula antes de "mas" porque, neste caso, indica oposição.',
            suggestion: 'Aceito,',
          },
        ],
      },
      {
        original:
          'A solução mais barata seria instalar 2 cartuchos paralelos, porém, não recomendamos a utilização de insumos paralelos e consequentimente não os vendemos.',
        corrected:
          'A solução mais barata seria instalar 2 cartuchos paralelos; porém, não recomendamos a utilização de insumos paralelos e, consequentemente, não os vendemos.',
        expected: [
          {
            excerpt: 'paralelos,',
            description:
              'Usa-se ponto e vírgula antes de "porém" para marcar pausa maior entre orações coordenadas.',
            suggestion: 'paralelos;',
          },
          {
            excerpt: 'e',
            description:
              'Deve haver vírgula para isolar a expressão intercalada "consequentemente" na frase.',
            suggestion: 'e,',
          },
          {
            excerpt: 'consequentimente',
            description:
              'A grafia ou flexão da palavra deve seguir a norma ortográfica e gramatical do português; deve haver vírgula para fechar o isolamento da expressão intercalada na frase.',
            suggestion: 'consequentemente,',
          },
        ],
      },
      {
        original: 'O sistema, parou ontem.',
        corrected: 'O sistema parou ontem.',
        expected: [
          {
            excerpt: 'sistema,',
            description:
              'Não se usa vírgula separando termos ligados diretamente na oração (como sujeito e verbo).',
            suggestion: 'sistema',
          },
        ],
      },
      {
        original: 'inicio com amanha e café ?',
        corrected: 'Início com amanhã e café?',
        expected: [
          {
            excerpt: 'inicio',
            description:
              'A frase deve iniciar com letra maiúscula e a palavra exige acento gráfico pela regra de tonicidade.',
            suggestion: 'Início',
          },
          {
            excerpt: 'amanha',
            description:
              'Usa-se o til para indicar a nasalização da vogal conforme a norma ortográfica.',
            suggestion: 'amanhã',
          },
          {
            excerpt: ' ?',
            description:
              'Sinais de pontuação devem ficar colados à palavra anterior, sem espaço antes.',
            suggestion: '?',
          },
        ],
      },
      {
        original: 'testando agora  este texto',
        corrected: 'Testando agora este texto.',
        expected: [
          {
            excerpt: 'testando',
            description: 'A primeira palavra da frase deve iniciar com letra maiúscula.',
            suggestion: 'Testando',
          },
          {
            excerpt: '  ',
            description: 'Entre palavras deve haver apenas um espaço simples.',
            suggestion: ' ',
          },
          {
            excerpt: 'texto',
            description: 'Frases declarativas devem ser encerradas com ponto final.',
            suggestion: 'texto.',
          },
        ],
      },
      {
        original: 'Eu vi o o gato.',
        corrected: 'Eu vi o gato.',
        expected: [
          {
            excerpt: 'o ',
            description:
              'Palavra repetida em sequência sem função enfática; mantenha apenas uma ocorrência.',
            suggestion: '',
          },
        ],
      },
    ];

    for (const tc of cases) {
      const spans = computeErrorSpansFromDiff(tc.original, tc.corrected);
      expect(
        spans.map((s) => ({
          excerpt: tc.original.slice(s.start, s.end),
          description: s.description,
          suggestion: s.suggestion,
        }))
      ).toEqual(tc.expected);
    }

    expect(describeTextCorrection('o o', 'o')).toBe(
      'Palavra repetida em sequência sem função enfática; mantenha apenas uma ocorrência.'
    );
    expect(describeTextCorrection(',aqui', ', aqui')).toBe(
      'Após sinais de pontuação, deve haver um espaço antes da próxima palavra.'
    );
    expect(describeTextCorrection('a', 'à')).toContain('crase');
    expect(describeTextCorrection('mais', 'mas')).toContain('oposição');
    expect(describeTextCorrection('mal', 'mau')).toContain('adjetivo');
    expect(describeTextCorrection('onde', 'aonde')).toContain('movimento');
    expect(describeTextCorrection('mim', 'eu')).toContain('infinitivo');
  });

  it('prioriza explicações contextuais retornadas pela IA alinhando âncoras curtas, amplas e expressões multipalavra', () => {
    const original = 'Aceito mas não concordo com você.';
    const corrected = 'Aceito, mas não concordo com você.';
    const customRule =
      'Deve haver vírgula antes de "mas" porque, neste caso, a conjunção expressa oposição.';

    // Formato amplo: "Aceito mas" -> "Aceito, mas"
    const spansWide = computeErrorSpansFromDiff(original, corrected, [
      { original: 'Aceito mas', corrected: 'Aceito, mas', rule: customRule },
    ]);
    expect(spansWide[0]?.description).toBe(customRule);

    // Formato ancorado na conjunção seguinte: "mas" -> ", mas"
    const spansNextWord = computeErrorSpansFromDiff(original, corrected, [
      { original: 'mas', corrected: ', mas', rule: customRule },
    ]);
    expect(spansNextWord[0]?.description).toBe(customRule);

    // Expressão multipalavra compartilhada ("nos vai" -> "nós vamos")
    const sharedRule =
      'O pronome "nós" leva acento agudo e exige o verbo na 1ª pessoa do plural ("vamos").';
    const sharedSpans = computeErrorSpansFromDiff('nos vai sair', 'nós vamos sair', [
      { original: 'nos vai', corrected: 'nós vamos', rule: sharedRule },
    ]);
    expect(sharedSpans.map((s) => s.description)).toEqual([sharedRule, sharedRule]);
  });

  it('consolida próclise e locuções hifenizadas em 1 único span sem espaço extra e descreve remoção de acento corretamente', () => {
    const original =
      'O software, que conecta-se ao calendário, ajuda no dia-a-dia, evita idéias e intuíto ruins, e não esqueça-se da infra-estrutura.';
    const corrected =
      'O software, que se conecta ao calendário, ajuda no dia a dia, evita ideias e intuito ruins, e não se esqueça da infraestrutura.';

    const spans = computeErrorSpansFromDiff(original, corrected);
    const items = spans.map((s) => ({
      excerpt: original.slice(s.start, s.end),
      suggestion: s.suggestion,
      description: s.description,
    }));

    expect(items).toEqual([
      {
        excerpt: 'conecta-se',
        suggestion: 'se conecta',
        description:
          'Palavra atrativa anterior (como pronome relativo ou advérbio negativo) exige próclise.',
      },
      {
        excerpt: 'dia-a-dia',
        suggestion: 'dia a dia',
        description: 'Pelo Acordo Ortográfico vigente, esta palavra ou locução grafa-se sem hífen.',
      },
      {
        excerpt: 'idéias',
        suggestion: 'ideias',
        description:
          'Esta palavra não leva acento gráfico conforme as regras atuais de acentuação do português.',
      },
      {
        excerpt: 'intuíto',
        suggestion: 'intuito',
        description:
          'Esta palavra não leva acento gráfico conforme as regras atuais de acentuação do português.',
      },
      {
        excerpt: 'esqueça-se',
        suggestion: 'se esqueça',
        description:
          'Palavra atrativa anterior (como pronome relativo ou advérbio negativo) exige próclise.',
      },
      {
        excerpt: 'infra-estrutura',
        suggestion: 'infraestrutura',
        description: 'Pelo Acordo Ortográfico vigente, esta palavra ou locução grafa-se sem hífen.',
      },
    ]);
  });

  it('alinha linhas por LCS quando o número de quebras de linha difere sem colapsar o texto inteiro', () => {
    const original = 'Linha um correta.\n\nLinha com corrije.\n\nLinha final correta.';
    const corrected = 'Linha um correta.\nLinha com corrige.\n\nLinha final correta.';
    const hunks = computeTextDiffHunks(original, corrected);
    expect(applyHunks(original, hunks)).toBe(corrected);
    expect(hunks.length).toBeGreaterThanOrEqual(2);
  });

  it('contextualiza erros de espaços desnecessários incluindo a palavra anterior junto ao espaço vazio', () => {
    // Espaço duplo entre palavras
    const multiText = 'Como ganhar  mais';
    const multiStart = multiText.indexOf('  ');
    expect(resolveIssueDisplayDiff(multiText, multiStart, multiStart + 2, ' ')).toEqual({
      original: 'ganhar␣␣',
      suggestion: 'ganhar␣',
      highlightSpaces: true,
    });

    // NBSP de contenteditable (espaço + \u00A0)
    const nbspText = 'Como ganhar \u00A0mais';
    const nbspStart = nbspText.indexOf(' \u00A0');
    expect(resolveIssueDisplayDiff(nbspText, nbspStart, nbspStart + 2, ' ')).toEqual({
      original: 'ganhar␣␣',
      suggestion: 'ganhar␣',
      highlightSpaces: true,
    });

    // Muitos espaços seguidos (5+)
    const wideText = 'Como ganhar      mais';
    const wideStart = wideText.indexOf('      ');
    expect(resolveIssueDisplayDiff(wideText, wideStart, wideStart + 6, ' ')).toEqual({
      original: 'ganhar [6 espaços]',
      suggestion: 'ganhar␣',
      highlightSpaces: true,
    });

    // Espaços sobrando no final da frase
    const trailingText = 'Tudo certo.   ';
    const trailingStart = trailingText.indexOf('   ');
    expect(resolveIssueDisplayDiff(trailingText, trailingStart, trailingStart + 3, '')).toEqual({
      original: 'certo.␣␣␣',
      suggestion: 'certo.',
      highlightSpaces: true,
    });

    // Espaço antes de pontuação
    const beforePunct = 'Você gosta de café ?';
    const punctStart = beforePunct.indexOf(' ?');
    expect(resolveIssueDisplayDiff(beforePunct, punctStart, punctStart + 2, '?')).toEqual({
      original: 'café␣?',
      suggestion: 'café?',
      highlightSpaces: true,
    });

    // Espaço no início da linha (sem palavra anterior) -> ancora na palavra seguinte
    const leadingText = '  Olá mundo';
    expect(resolveIssueDisplayDiff(leadingText, 0, 2, '')).toEqual({
      original: '␣␣Olá',
      suggestion: 'Olá',
      highlightSpaces: true,
    });

    // Palavra com erro colada em espaço duplo (hunk combinado "ganha  " -> "ganhar ")
    expect(resolveIssueDisplayDiff('Como ganha  mais', 5, 12, 'ganhar ')).toEqual({
      original: 'ganha␣␣',
      suggestion: 'ganhar␣',
      highlightSpaces: true,
    });

    // Palavra normal permanece intacta sem destaque de espaço
    expect(resolveIssueDisplayDiff('Tenho dinheru.', 6, 13, 'dinheiro')).toEqual({
      original: 'dinheru',
      suggestion: 'dinheiro',
      highlightSpaces: false,
    });
  });
});
