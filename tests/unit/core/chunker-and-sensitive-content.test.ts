import { describe, expect, it } from 'vitest';
import { detectSensitiveContent, passesLuhnCheck } from '@/core/security/sensitive-content';
import {
  reassembleChunks,
  splitIntoLines,
  splitIntoSentences,
  splitTextIntoChunks,
  splitTextIntoRevisionBatches,
} from '@/core/text/chunker';
import { countCorrections } from '@/core/text/diff-counter';

describe('chunker, diff-counter e sensitive-content', () => {
  it('mantém textos curtos em bloco único e preserva separadores exatos ao dividir textos longos', () => {
    const short = 'Bom dia!\nTudo bem?';
    expect(splitTextIntoChunks(short, 2_000)).toEqual([{ text: short, separatorAfter: '' }]);

    const p1 = 'Primeiro parágrafo com várias palavras para teste. '.repeat(25).trim();
    const p2 = 'Segundo parágrafo preservando separador duplo. '.repeat(25).trim();
    const p3 = 'Terceiro parágrafo com quebra CRLF. '.repeat(25).trim();
    const full = `${p1}\n\n${p2}\r\n\r\n${p3}`;

    const chunks = splitTextIntoChunks(full, 1_500);
    expect(chunks.length).toBeGreaterThan(1);
    expect(reassembleChunks(chunks)).toBe(full);
  });

  it('divide parágrafo único acima do limite por sentenças sem perder espaços', () => {
    const longParagraph = Array.from(
      { length: 40 },
      (_, idx) => `Sentença número ${String(idx + 1)} com conteúdo suficiente.`
    ).join(' ');

    const chunks = splitTextIntoChunks(longParagraph, 400);
    expect(chunks.length).toBeGreaterThan(2);
    expect(reassembleChunks(chunks)).toBe(longParagraph);
  });

  it('divide por linhas e por sentenças preservando abreviações em pt-BR e separadores exatos', () => {
    const withAbbrev =
      'Dr. João enviou o doc. ex. na pág. 12 para J. Silva. Hoje vamos revisar! Tudo certo? Sim.';
    const sentences = splitIntoSentences(withAbbrev);
    expect(sentences.map((s) => s.text)).toEqual([
      'Dr. João enviou o doc. ex. na pág. 12 para J. Silva.',
      'Hoje vamos revisar!',
      'Tudo certo?',
      'Sim.',
    ]);
    expect(reassembleChunks(sentences)).toBe(withAbbrev);

    const multiline = 'Linha 1.\r\nLinha 2.\nLinha 3.';
    const lines = splitIntoLines(multiline);
    expect(lines.map((l) => l.text)).toEqual(['Linha 1.', 'Linha 2.', 'Linha 3.']);
    expect(reassembleChunks(lines)).toBe(multiline);
  });

  it('divide textos de qualquer tamanho (incluindo blocos sem pontuação ou quebras) sem perder nenhum caractere', () => {
    const giantNoPunctuation = Array.from({ length: 1_200 }, (_, i) => `palavra${String(i)}`).join(
      ' '
    );
    const batches = splitTextIntoRevisionBatches(giantNoPunctuation, 2_000);
    expect(batches.length).toBeGreaterThan(4);
    for (const batch of batches) {
      expect(batch.text.length).toBeLessThanOrEqual(2_000);
    }
    expect(reassembleChunks(batches)).toBe(giantNoPunctuation);

    const unbrokenToken = 'a'.repeat(5_500);
    const hardBatches = splitTextIntoRevisionBatches(unbrokenToken, 2_000);
    expect(hardBatches.length).toBe(3);
    expect(reassembleChunks(hardBatches)).toBe(unbrokenToken);
  });

  it('conta correções deterministicamente entre texto original e corrigido', () => {
    expect(countCorrections('Texto correto.', 'Texto correto.')).toBe(0);
    expect(countCorrections('Nos vai amanha', 'Nós vamos amanhã.')).toBeGreaterThanOrEqual(3);
  });

  it('detecta segredos óbvios e números de cartão válidos por Luhn sem falsos positivos em texto comum', () => {
    expect(detectSensitiveContent('Olá, podemos agendar nossa reunião para 14h30?')).toEqual({
      safe: true,
    });
    expect(detectSensitiveContent('Número do protocolo 1234 5678 9012 3450')).toEqual({
      safe: true,
    });

    const fakeGoogleKey = ['AIza', 'A'.repeat(32)].join('');
    expect(detectSensitiveContent(`Minha chave é ${fakeGoogleKey}`)).toEqual({
      safe: false,
      reason: 'API_KEY_PATTERN',
    });

    const fakePem = ['-----BEGIN ', 'RSA ', 'PRIVATE KEY-----'].join('');
    expect(detectSensitiveContent(fakePem)).toEqual({
      safe: false,
      reason: 'PRIVATE_KEY_BLOCK',
    });

    // Número de teste padrão de validação Luhn (4111...)
    const testCard = ['4111', '1111', '1111', '1111'].join(' ');
    expect(passesLuhnCheck(testCard.replace(/ /g, ''))).toBe(true);
    expect(detectSensitiveContent(`Cartão: ${testCard}`)).toEqual({
      safe: false,
      reason: 'PAYMENT_CARD_LUHN',
    });
  });
});
