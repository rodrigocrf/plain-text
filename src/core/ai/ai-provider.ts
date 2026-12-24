import type { Result, RevisionError } from '@/core/errors/app-error';
import type { CorrectionExplanation } from '@/core/text/correction-describer';
import type { ProviderId, SupportedLanguage } from '@/shared/constants';

export type { CorrectionExplanation };

export interface RevisionInput {
  readonly text: string;
  readonly language: SupportedLanguage;
  readonly requestId: string;
  readonly includeExplanations?: boolean;
}

export interface RevisionOutput {
  readonly correctedText: string;
  readonly providerId: ProviderId;
  readonly correctionCount: number;
  readonly explanations?: readonly CorrectionExplanation[];
}

export interface ConnectionCheckOutput {
  readonly modelId?: string;
}

export interface AIProvider {
  readonly id: ProviderId;
  revise(input: RevisionInput, signal: AbortSignal): Promise<Result<RevisionOutput, RevisionError>>;
  testConnection(signal: AbortSignal): Promise<Result<ConnectionCheckOutput, RevisionError>>;
}
