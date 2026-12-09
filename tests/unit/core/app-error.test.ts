import { describe, expect, it } from 'vitest';
import { createRevisionError, err, ok } from '@/core/errors/app-error';

describe('app-error helpers', () => {
  it('cria resultado ok imutável', () => {
    const result = ok('texto revisado');
    expect(result).toEqual({ ok: true, value: 'texto revisado' });
  });

  it('cria resultado de erro com retryAfterMs opcional respeitando exactOptionalPropertyTypes', () => {
    const baseError = createRevisionError('TIMEOUT', true);
    expect(baseError).toEqual({ code: 'TIMEOUT', retryable: true });
    expect('retryAfterMs' in baseError).toBe(false);

    const rateLimitError = err(createRevisionError('RATE_LIMITED', true, 5_000));
    expect(rateLimitError).toEqual({
      ok: false,
      error: { code: 'RATE_LIMITED', retryable: true, retryAfterMs: 5_000 },
    });
  });
});
