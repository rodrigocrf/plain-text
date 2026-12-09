import type { AIProvider, ConnectionCheckOutput, RevisionOutput } from '@/core/ai/ai-provider';
import { createRevisionError, err, type Result, type RevisionError } from '@/core/errors/app-error';

export function isChromeProofreaderApiPresent(): boolean {
  const maybeProofreader: unknown = Reflect.get(globalThis, 'Proofreader');
  return typeof maybeProofreader === 'function' || typeof maybeProofreader === 'object';
}

/**
 * Stub intencionalmente inativo no MVP (ADR-0002).
 * A API Proofreader / Gemini Nano on-device ainda possui requisitos restritivos
 * de hardware e suporte desigual entre Chrome e Edge.
 */
export class ChromeBuiltInProvider implements AIProvider {
  public readonly id = 'chrome-builtin' as const;

  public revise(): Promise<Result<RevisionOutput, RevisionError>> {
    return Promise.resolve(err(createRevisionError('PROVIDER_DISABLED', false)));
  }

  public testConnection(): Promise<Result<ConnectionCheckOutput, RevisionError>> {
    return Promise.resolve(err(createRevisionError('PROVIDER_DISABLED', false)));
  }
}
