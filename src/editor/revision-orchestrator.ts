import {
  createRevisionError,
  err,
  ok,
  type Result,
  type RevisionError,
} from '@/core/errors/app-error';
import { detectSensitiveContent } from '@/core/security/sensitive-content';
import {
  reassembleChunks,
  splitTextIntoRevisionBatches,
  type TextChunk,
} from '@/core/text/chunker';
import { countCorrections } from '@/core/text/diff-counter';
import {
  EDITOR_REVISION_BATCH_CHARS,
  MAX_TEXT_LENGTH_CHARS,
  type ProviderId,
} from '@/shared/constants';
import type { SpellcheckWordSpan } from '@/shared/messages';
import type { EditorClient } from '@/editor/editor-client';

const MAX_EDITOR_SPELLCHECK_ISSUES = 300;

export interface UnlimitedRevisionProgress {
  readonly completedBatches: number;
  readonly totalBatches: number;
  readonly processedChars: number;
  readonly totalChars: number;
}

export interface UnlimitedRevisionResult {
  readonly correctedText: string;
  readonly correctionCount: number;
  readonly providerId: ProviderId;
  readonly batchCount: number;
}

export interface UnlimitedRevisionOptions {
  readonly signal: AbortSignal;
  readonly batchMaxChars?: number;
  readonly onProgress?: (progress: UnlimitedRevisionProgress) => void;
}

function appendShiftedEditorSpans(
  target: SpellcheckWordSpan[],
  spans: readonly SpellcheckWordSpan[],
  offset: number
): void {
  for (const span of spans) {
    if (target.length >= MAX_EDITOR_SPELLCHECK_ISSUES) {
      return;
    }
    target.push({
      start: span.start + offset,
      end: span.end + offset,
      ...(span.description !== undefined ? { description: span.description } : {}),
      ...(span.suggestion !== undefined ? { suggestion: span.suggestion } : {}),
    });
  }
}

export async function spellcheckUnlimitedText(
  text: string,
  client: EditorClient,
  signal?: AbortSignal
): Promise<readonly SpellcheckWordSpan[]> {
  if (text.trim().length === 0 || !detectSensitiveContent(text).safe) {
    return [];
  }

  const batches = splitTextIntoRevisionBatches(text, MAX_TEXT_LENGTH_CHARS);
  const allIssues: SpellcheckWordSpan[] = [];
  let offset = 0;

  for (const batch of batches) {
    if (signal?.aborted || allIssues.length >= MAX_EDITOR_SPELLCHECK_ISSUES) {
      break;
    }
    if (batch.text.trim().length > 0) {
      const spans = await client.spellcheck(batch.text);
      if (signal?.aborted) {
        return [];
      }
      appendShiftedEditorSpans(allIssues, spans, offset);
    }
    offset += batch.text.length + batch.separatorAfter.length;
  }

  return allIssues;
}

async function processSingleRevisionBatch(
  batch: TextChunk,
  client: EditorClient
): Promise<
  Result<
    {
      readonly chunk: TextChunk;
      readonly providerId?: ProviderId;
    },
    RevisionError
  >
> {
  if (batch.text.trim().length === 0) {
    return ok({ chunk: batch });
  }
  const res = await client.reviseText(batch.text);
  if (!res.ok) {
    return res;
  }
  return ok({
    chunk: { text: res.value.correctedText, separatorAfter: batch.separatorAfter },
    providerId: res.value.providerId,
  });
}

function isSignalAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

async function runBatchSequence(
  batches: readonly TextChunk[],
  totalChars: number,
  client: EditorClient,
  options: UnlimitedRevisionOptions
): Promise<
  Result<{ readonly chunks: TextChunk[]; readonly providerId: ProviderId }, RevisionError>
> {
  const revisedChunks: TextChunk[] = [];
  let resolvedProvider: ProviderId = 'gemini';
  let processedChars = 0;

  for (let i = 0; i < batches.length; i += 1) {
    if (isSignalAborted(options.signal)) {
      return err(createRevisionError('TIMEOUT', true));
    }
    const batch = batches[i];
    if (!batch) {
      continue;
    }
    const batchResult = await processSingleRevisionBatch(batch, client);
    if (isSignalAborted(options.signal)) {
      return err(createRevisionError('TIMEOUT', true));
    }
    if (!batchResult.ok) {
      return batchResult;
    }
    revisedChunks.push(batchResult.value.chunk);
    if (batchResult.value.providerId) {
      resolvedProvider = batchResult.value.providerId;
    }
    processedChars += batch.text.length + batch.separatorAfter.length;
    options.onProgress?.({
      completedBatches: i + 1,
      totalBatches: batches.length,
      processedChars,
      totalChars,
    });
  }

  return ok({ chunks: revisedChunks, providerId: resolvedProvider });
}

export async function reviseUnlimitedText(
  text: string,
  client: EditorClient,
  options: UnlimitedRevisionOptions
): Promise<Result<UnlimitedRevisionResult, RevisionError>> {
  if (text.trim().length === 0) {
    return ok({
      correctedText: text,
      correctionCount: 0,
      providerId: 'gemini',
      batchCount: 0,
    });
  }
  if (!detectSensitiveContent(text).safe) {
    return err(createRevisionError('SENSITIVE_CONTENT_DETECTED', false));
  }

  const maxBatch = Math.min(
    options.batchMaxChars ?? EDITOR_REVISION_BATCH_CHARS,
    MAX_TEXT_LENGTH_CHARS
  );
  const batches = splitTextIntoRevisionBatches(text, maxBatch);
  options.onProgress?.({
    completedBatches: 0,
    totalBatches: batches.length,
    processedChars: 0,
    totalChars: text.length,
  });

  const sequenceResult = await runBatchSequence(batches, text.length, client, options);
  if (!sequenceResult.ok) {
    return sequenceResult;
  }

  const correctedText = reassembleChunks(sequenceResult.value.chunks);
  return ok({
    correctedText,
    correctionCount: countCorrections(text, correctedText),
    providerId: sequenceResult.value.providerId,
    batchCount: batches.length,
  });
}
