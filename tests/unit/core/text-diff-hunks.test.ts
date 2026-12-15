import { describe, expect, it } from 'vitest';
import { describeTextCorrection } from '@/core/text/correction-describer';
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

  it('gera descrições breves e sugestões exatas para cada categoria de correção', () => {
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
        original:
          'A solução mais barata seria instalar 2 cartuchos paralelos, porém, não recomendamos a utilização de insumos paralelos e consequentimente não os vendemos.',
        corrected:
          'A solução mais barata seria instalar 2 cartuchos paralelos; porém, não recomendamos a utilização de insumos paralelos e, consequentemente, não os vendemos.',
        expected: [
          {
            excerpt: 'paralelos,',
            description: 'Trocar vírgula por ponto e vírgula',
            suggestion: 'paralelos;',
          },
          {
            excerpt: 'e',
            description: 'Adicionar vírgula',
            suggestion: 'e,',
          },
          {
            excerpt: 'consequentimente',
            description: 'Corrigir ortografia ou concordância e adicionar vírgula',
            suggestion: 'consequentemente,',
          },
        ],
      },
      {
        original: 'O sistema, parou ontem.',
        corrected: 'O sistema parou ontem.',
        expected: [{ excerpt: 'sistema,', description: 'Remover vírgula', suggestion: 'sistema' }],
      },
      {
        original: 'inicio com amanha e café ?',
        corrected: 'Início com amanhã e café?',
        expected: [
          {
            excerpt: 'inicio',
            description: 'Corrigir maiúscula e acentuação',
            suggestion: 'Início',
          },
          { excerpt: 'amanha', description: 'Corrigir acentuação', suggestion: 'amanhã' },
          {
            excerpt: ' ?',
            description: 'Remover espaço antes da pontuação',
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
            description: 'Corrigir inicial maiúscula',
            suggestion: 'Testando',
          },
          { excerpt: '  ', description: 'Remover espaço extra', suggestion: ' ' },
          { excerpt: 'texto', description: 'Adicionar ponto final', suggestion: 'texto.' },
        ],
      },
      {
        original: 'Eu vi o o gato.',
        corrected: 'Eu vi o gato.',
        expected: [{ excerpt: 'o ', description: 'Remover trecho redundante', suggestion: '' }],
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

    expect(describeTextCorrection('o o', 'o')).toBe('Remover palavra repetida');
    expect(describeTextCorrection(',aqui', ', aqui')).toBe('Adicionar espaço após a pontuação');
  });
});
