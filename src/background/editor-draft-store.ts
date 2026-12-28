import { EDITOR_HANDOFF_TTL_MS } from '@/shared/constants';

const MAX_DRAFT_ENTRIES = 5;

interface EphemeralDraftEntry {
  readonly text: string;
  readonly expiresAtMs: number;
}

/**
 * Armazena rascunhos de transferência (campo do site -> Editor autônomo) estritamente em RAM
 * por uso único e TTL curto, sem jamais gravar texto do usuário em chrome.storage ou disco.
 */
export class EditorDraftStore {
  private readonly entries = new Map<string, EphemeralDraftEntry>();
  private readonly ttlMs: number;

  constructor(ttlMs = EDITOR_HANDOFF_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  private pruneExpired(nowMs: number): void {
    for (const [token, entry] of this.entries) {
      if (nowMs > entry.expiresAtMs) {
        this.entries.delete(token);
      }
    }
  }

  public put(text: string, nowMs = Date.now()): string {
    this.pruneExpired(nowMs);
    if (this.entries.size >= MAX_DRAFT_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }
    const token = crypto.randomUUID();
    this.entries.set(token, { text, expiresAtMs: nowMs + this.ttlMs });
    return token;
  }

  public consume(token: string, nowMs = Date.now()): string | null {
    this.pruneExpired(nowMs);
    const entry = this.entries.get(token);
    if (!entry) {
      return null;
    }
    this.entries.delete(token);
    return nowMs <= entry.expiresAtMs ? entry.text : null;
  }
}
