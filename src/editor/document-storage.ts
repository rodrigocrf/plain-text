import {
  computeDocumentStats,
  documentModelToPlainText,
  normalizeDocumentTitle,
  normalizeFontFamily,
  normalizeFontSizePt,
  type BlockType,
  type DocumentBlock,
  type DocumentModel,
  type InlineRun,
  type TextAlign,
} from '@/core/editor/document-model';
import { isPlainRecord, STORAGE_KEYS } from '@/shared/storage-schema';

const DB_NAME = 'plain-text-documents';
const DB_VERSION = 1;
const STORE_NAME = 'documents';
const MAX_SAVED_DOCUMENTS = 200;
const MAX_PREVIEW_CHARS = 90;

export interface SavedDocumentRecord {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly wordCount: number;
  readonly preview: string;
  readonly model: DocumentModel;
}

export interface DocumentRepository {
  list(): Promise<readonly SavedDocumentRecord[]>;
  get(id: string): Promise<SavedDocumentRecord | null>;
  save(record: SavedDocumentRecord): Promise<void>;
  remove(id: string): Promise<void>;
  clearAll(): Promise<void>;
}

const VALID_BLOCK_TYPES = new Set<string>([
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'blockquote',
  'bullet-item',
  'ordered-item',
]);

function parseBlockType(raw: unknown): BlockType {
  if (typeof raw === 'string' && VALID_BLOCK_TYPES.has(raw)) {
    if (
      raw === 'heading1' ||
      raw === 'heading2' ||
      raw === 'heading3' ||
      raw === 'blockquote' ||
      raw === 'bullet-item' ||
      raw === 'ordered-item'
    ) {
      return raw;
    }
  }
  return 'paragraph';
}

function parseTextAlign(raw: unknown): TextAlign {
  if (raw === 'center' || raw === 'right' || raw === 'justify') {
    return raw;
  }
  return 'left';
}

function parseRunFontProps(
  raw: Record<string, unknown>
): Pick<InlineRun, 'fontFamily' | 'fontSizePt'> {
  const fontFamily =
    typeof raw['fontFamily'] === 'string' ? normalizeFontFamily(raw['fontFamily']) : undefined;
  const fontSizePt =
    typeof raw['fontSizePt'] === 'number' ? normalizeFontSizePt(raw['fontSizePt']) : undefined;
  return {
    ...(fontFamily !== undefined ? { fontFamily } : {}),
    ...(fontSizePt !== undefined ? { fontSizePt } : {}),
  };
}

function parseInlineRun(raw: unknown): InlineRun | null {
  if (!isPlainRecord(raw) || typeof raw['text'] !== 'string') {
    return null;
  }
  return {
    text: raw['text'],
    ...(raw['bold'] === true ? { bold: true } : {}),
    ...(raw['italic'] === true ? { italic: true } : {}),
    ...(raw['underline'] === true ? { underline: true } : {}),
    ...(raw['strikethrough'] === true ? { strikethrough: true } : {}),
    ...parseRunFontProps(raw),
  };
}

function parseDocumentBlock(raw: unknown): DocumentBlock | null {
  if (!isPlainRecord(raw) || !Array.isArray(raw['runs'])) {
    return null;
  }
  const runs: InlineRun[] = [];
  for (const item of raw['runs']) {
    const parsed = parseInlineRun(item);
    if (parsed) {
      runs.push(parsed);
    }
  }
  return {
    type: parseBlockType(raw['type']),
    align: parseTextAlign(raw['align']),
    runs,
  };
}

function parseDocumentModel(raw: unknown): DocumentModel | null {
  if (!isPlainRecord(raw) || !Array.isArray(raw['blocks'])) {
    return null;
  }
  const blocks: DocumentBlock[] = [];
  for (const item of raw['blocks']) {
    const parsed = parseDocumentBlock(item);
    if (parsed) {
      blocks.push(parsed);
    }
  }
  return {
    title: normalizeDocumentTitle(typeof raw['title'] === 'string' ? raw['title'] : ''),
    fontFamily: normalizeFontFamily(raw['fontFamily']),
    fontSizePt: normalizeFontSizePt(raw['fontSizePt']),
    blocks: blocks.length > 0 ? blocks : [{ type: 'paragraph', align: 'left', runs: [] }],
  };
}

export function parseSavedDocumentRecord(raw: unknown): SavedDocumentRecord | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const id = raw['id'];
  const createdAt = raw['createdAt'];
  const updatedAt = raw['updatedAt'];
  const model = parseDocumentModel(raw['model']);
  if (
    typeof id !== 'string' ||
    id.trim().length === 0 ||
    typeof createdAt !== 'string' ||
    typeof updatedAt !== 'string' ||
    !model
  ) {
    return null;
  }
  const plain = documentModelToPlainText(model);
  return {
    id,
    title: model.title,
    createdAt,
    updatedAt,
    wordCount: computeDocumentStats(plain).words,
    preview: buildPreviewSnippet(plain),
    model,
  };
}

function buildPreviewSnippet(plainText: string): string {
  const collapsed = plainText.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_PREVIEW_CHARS) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_PREVIEW_CHARS - 1).trimEnd()}…`;
}

export function buildSavedDocumentRecord(
  id: string,
  model: DocumentModel,
  existingCreatedAt?: string,
  nowIso = new Date().toISOString()
): SavedDocumentRecord {
  const plain = documentModelToPlainText(model);
  const stats = computeDocumentStats(plain);
  return {
    id,
    title: normalizeDocumentTitle(model.title),
    createdAt: existingCreatedAt ?? nowIso,
    updatedAt: nowIso,
    wordCount: stats.words,
    preview: buildPreviewSnippet(plain),
    model: {
      ...model,
      title: normalizeDocumentTitle(model.title),
    },
  };
}

function sortNewestFirst(records: readonly SavedDocumentRecord[]): SavedDocumentRecord[] {
  return [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function openDocumentsDb(idbFactory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idbFactory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error('Falha ao abrir IndexedDB local de documentos.'));
    };
  });
}

function runIdbRequest<T>(request: IDBRequest<T>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error('Falha em operação IndexedDB.'));
    };
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = () => {
      reject(new Error('Falha ao concluir transação IndexedDB.'));
    };
    tx.onabort = () => {
      reject(new Error('Transação IndexedDB cancelada.'));
    };
  });
}

function parseRawRecordsList(rawList: unknown): SavedDocumentRecord[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const parsed: SavedDocumentRecord[] = [];
  for (const item of rawList) {
    const record = parseSavedDocumentRecord(item);
    if (record) {
      parsed.push(record);
    }
  }
  return sortNewestFirst(parsed);
}

async function pruneOverflowInDb(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const all = parseRawRecordsList(await runIdbRequest(store.getAll()));
  if (all.length <= MAX_SAVED_DOCUMENTS) {
    await waitTransaction(tx);
    return;
  }
  for (const stale of all.slice(MAX_SAVED_DOCUMENTS)) {
    store.delete(stale.id);
  }
  await waitTransaction(tx);
}

export function createInMemoryDocumentRepository(
  initialRecords: readonly SavedDocumentRecord[] = []
): DocumentRepository {
  const store = new Map<string, SavedDocumentRecord>();
  for (const rec of initialRecords) {
    store.set(rec.id, rec);
  }

  return {
    list: () => Promise.resolve(sortNewestFirst(Array.from(store.values()))),
    get: (id) => Promise.resolve(store.get(id) ?? null),
    save: (record) => {
      store.set(record.id, record);
      if (store.size > MAX_SAVED_DOCUMENTS) {
        const sorted = sortNewestFirst(Array.from(store.values()));
        for (const stale of sorted.slice(MAX_SAVED_DOCUMENTS)) {
          store.delete(stale.id);
        }
      }
      return Promise.resolve();
    },
    remove: (id) => {
      store.delete(id);
      return Promise.resolve();
    },
    clearAll: () => {
      store.clear();
      return Promise.resolve();
    },
  };
}

function resolveIdbFactory(win: Window): IDBFactory | null {
  const raw: unknown = Reflect.get(win, 'indexedDB');
  if (typeof raw === 'object' && raw !== null && typeof Reflect.get(raw, 'open') === 'function') {
    return win.indexedDB;
  }
  return null;
}

class IndexedDbDocumentRepository implements DocumentRepository {
  private readonly factory: IDBFactory;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(factory: IDBFactory) {
    this.factory = factory;
  }

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDocumentsDb(this.factory).catch((error: unknown) => {
        this.dbPromise = null;
        throw error;
      });
    }
    return this.dbPromise;
  }

  public async list(): Promise<readonly SavedDocumentRecord[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const raw: unknown = await runIdbRequest(tx.objectStore(STORE_NAME).getAll());
    return parseRawRecordsList(raw);
  }

  public async get(id: string): Promise<SavedDocumentRecord | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const raw: unknown = await runIdbRequest(tx.objectStore(STORE_NAME).get(id));
    return parseSavedDocumentRecord(raw);
  }

  public async save(record: SavedDocumentRecord): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    await waitTransaction(tx);
    await pruneOverflowInDb(db);
  }

  public async remove(id: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    await waitTransaction(tx);
  }

  public async clearAll(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    await waitTransaction(tx);
  }
}

export function createBrowserDocumentRepository(win: Window = window): DocumentRepository {
  const factory = resolveIdbFactory(win);
  if (!factory) {
    return createInMemoryDocumentRepository();
  }
  return new IndexedDbDocumentRepository(factory);
}

function getChromeLocalStorageArea(): chrome.storage.LocalStorageArea | null {
  const maybeChrome: unknown = Reflect.get(globalThis, 'chrome');
  if (typeof maybeChrome !== 'object' || maybeChrome === null) {
    return null;
  }
  const maybeStorage: unknown = Reflect.get(maybeChrome, 'storage');
  if (typeof maybeStorage !== 'object' || maybeStorage === null) {
    return null;
  }
  const maybeLocal: unknown = Reflect.get(maybeStorage, 'local');
  if (
    typeof maybeLocal !== 'object' ||
    maybeLocal === null ||
    typeof Reflect.get(maybeLocal, 'get') !== 'function' ||
    typeof Reflect.get(maybeLocal, 'set') !== 'function'
  ) {
    return null;
  }
  return chrome.storage.local;
}

export async function loadEditorAutoSavePreference(): Promise<boolean> {
  const local = getChromeLocalStorageArea();
  if (!local) {
    return true;
  }
  try {
    const stored = await local.get(STORAGE_KEYS.editorAutoSaveEnabled);
    const rawValue: unknown = stored[STORAGE_KEYS.editorAutoSaveEnabled];
    return typeof rawValue === 'boolean' ? rawValue : true;
  } catch {
    return true;
  }
}

export async function saveEditorAutoSavePreference(enabled: boolean): Promise<void> {
  const local = getChromeLocalStorageArea();
  if (!local) {
    return;
  }
  try {
    await local.set({ [STORAGE_KEYS.editorAutoSaveEnabled]: enabled });
  } catch {
    // Falha silenciosa não interrompe edição local
  }
}
