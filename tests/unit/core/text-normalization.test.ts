import { describe, expect, it } from 'vitest';
import {
  mapAnalysisSpansToRaw,
  normalizeComparableText,
  prepareTextForAnalysis,
} from '@/core/text/text-normalization';

describe('text-normalization', () => {
  it('normaliza zero-width spaces, BOM, NBSP e CRLF mantendo texto limpo idêntico', () => {
    const lexicalRaw = 'Olá\u200B\u00A0pessoal,\r\n\r\nFazem\uFEFF seis\u202Fmeses.';
    expect(normalizeComparableText(lexicalRaw)).toBe('Olá pessoal,\n\nFazem seis meses.');
  });

  it('usa caminho rápido sem alocação de mapa quando não há caracteres removidos', () => {
    const raw = 'Olá\u00A0pessoal,\n\nTudo bem.';
    const prepared = prepareTextForAnalysis(raw);
    expect(prepared.analysisText).toBe('Olá pessoal,\n\nTudo bem.');
    expect(prepared.rawIndexByAnalysisChar).toBeNull();

    const spans = [{ start: 0, end: 3, suggestion: 'Olá,' }];
    expect(mapAnalysisSpansToRaw(prepared, spans)).toBe(spans);
  });

  it('remapeia offsets de análise de volta para posições exatas do DOM bruto com \\u200B e CRLF', () => {
    const raw = 'Olá\u200B pessoal,\r\n\r\nFazem\u200B seis relatóios.';
    const prepared = prepareTextForAnalysis(raw);
    expect(prepared.analysisText).toBe('Olá pessoal,\n\nFazem seis relatóios.');

    const startRelatoios = prepared.analysisText.indexOf('relatóios');
    const mapped = mapAnalysisSpansToRaw(prepared, [
      {
        start: startRelatoios,
        end: startRelatoios + 'relatóios'.length,
        description: 'Erro de digitação',
        suggestion: 'relatórios',
      },
    ]);
    expect(mapped).toHaveLength(1);
    const span = mapped[0];
    expect(span).toBeDefined();
    expect(raw.slice(span?.start ?? 0, span?.end ?? 0)).toBe('relatóios');
    expect(span?.suggestion).toBe('relatórios');
  });
});
