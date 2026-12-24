const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu;
const MAX_LCS_TOKENS = 400;

function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

function computeLcsLength(a: readonly string[], b: readonly string[]): number {
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1).fill(0);
  let curr = new Array<number>(n + 1).fill(0);

  for (let i = 1; i <= m; i += 1) {
    const aToken = a[i - 1];
    for (let j = 1; j <= n; j += 1) {
      if (aToken === b[j - 1]) {
        curr[j] = (prev[j - 1] ?? 0) + 1;
      } else {
        const up = prev[j] ?? 0;
        const left = curr[j - 1] ?? 0;
        curr[j] = up >= left ? up : left;
      }
    }
    const swap = prev;
    prev = curr;
    curr = swap;
    curr.fill(0);
  }
  return prev[n] ?? 0;
}

function countLineTokenEdits(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  const origTokens = tokenize(a);
  const corrTokens = tokenize(b);
  if (origTokens.length === 0 || corrTokens.length === 0) {
    return 1;
  }
  if (origTokens.length > MAX_LCS_TOKENS || corrTokens.length > MAX_LCS_TOKENS) {
    return 1;
  }
  const lcs = computeLcsLength(origTokens, corrTokens);
  return Math.max(1, Math.max(origTokens.length - lcs, corrTokens.length - lcs));
}

function countByLineFallback(original: string, corrected: string): number {
  const origLines = original.split(/\r?\n/);
  const corrLines = corrected.split(/\r?\n/);
  const maxLines = Math.max(origLines.length, corrLines.length);
  let diffs = 0;

  for (let i = 0; i < maxLines; i += 1) {
    const a = origLines[i] ?? '';
    const b = corrLines[i] ?? '';
    if (a !== b) {
      diffs += countLineTokenEdits(a, b);
    }
  }
  return Math.max(1, diffs);
}

export function countCorrections(original: string, corrected: string): number {
  if (original === corrected) {
    return 0;
  }

  const origTokens = tokenize(original);
  const corrTokens = tokenize(corrected);
  if (origTokens.length === 0 || corrTokens.length === 0) {
    return 1;
  }

  if (origTokens.length > MAX_LCS_TOKENS || corrTokens.length > MAX_LCS_TOKENS) {
    return countByLineFallback(original, corrected);
  }

  const lcs = computeLcsLength(origTokens, corrTokens);
  const edits = Math.max(origTokens.length - lcs, corrTokens.length - lcs);
  return Math.max(1, edits);
}
