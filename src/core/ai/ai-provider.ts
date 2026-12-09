import type { Result, RevisionError } from '@/core/errors/app-error';
import type { ProviderId, SupportedLanguage } from '@/shared/constants';

export interface RevisionInput {
  readonly text: string;
  readonly language: SupportedLanguage;
  readonly requestId: string;
}

export interface RevisionOutput {
  readonly correctedText: string;
  readonly providerId: ProviderId;
  readonly correctionCount: number;
}

export interface ConnectionCheckOutput {
  readonly modelId?: string;
}

export interface AIProvider {
  readonly id: ProviderId;
  revise(input: RevisionInput, signal: AbortSignal): Promise<Result<RevisionOutput, RevisionError>>;
  testConnection(signal: AbortSignal): Promise<Result<ConnectionCheckOutput, RevisionError>>;
}
