import { describe, expect, it } from 'vitest';
import { computeTextDiffHunks } from '@/core/text/text-diff-hunks';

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
});
