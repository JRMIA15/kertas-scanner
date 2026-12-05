import type {
  DocumentRecord,
  DocumentSummary,
  FilterType,
  PageRecord,
  QuadPoints,
  RotationDegrees,
} from '../types/scanner';
import { formatDefaultScanTitle } from '../utils/filename';
import { getDatabase } from './database';

export interface NewPageInput {
  id?: string;
  rawBlob: Blob;
  quadPoints: QuadPoints;
  processedBlob: Blob;
  thumbBlob: Blob;
  filterType: FilterType;
  rotationDegrees: RotationDegrees;
  width: number;
  height: number;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function createDocument(params: {
  title?: string;
  defaultFilter?: FilterType;
  pages?: NewPageInput[];
  now?: number;
}): Promise<{ document: DocumentRecord; pages: PageRecord[] }> {
  const db = await getDatabase();
  const now = params.now ?? Date.now();
  const docId = generateId();
  const defaultFilter = params.defaultFilter ?? 'magic';
  const pageInputs = params.pages ?? [];

  const pages: PageRecord[] = pageInputs.map((input) => ({
    id: input.id ?? generateId(),
    documentId: docId,
    rawBlob: input.rawBlob,
    quadPoints: input.quadPoints,
    processedBlob: input.processedBlob,
    thumbBlob: input.thumbBlob,
    filterType: input.filterType,
    rotationDegrees: input.rotationDegrees,
    width: input.width,
    height: input.height,
  }));

  const document: DocumentRecord = {
    id: docId,
    title: params.title?.trim() || formatDefaultScanTitle(new Date(now)),
    createdAt: now,
    updatedAt: now,
    defaultFilter,
    pageIds: pages.map((p) => p.id),
  };

  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  await tx.objectStore('documents').put(document);
  const pageStore = tx.objectStore('pages');
  for (const page of pages) {
    await pageStore.put(page);
  }
  await tx.done;

  return { document, pages };
}

export async function listDocumentSummaries(query = ''): Promise<DocumentSummary[]> {
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readonly');
  const docs = await tx.objectStore('documents').getAll();
  const sorted = docs.sort((a, b) => b.updatedAt - a.updatedAt);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? sorted.filter((doc) => doc.title.toLowerCase().includes(normalizedQuery))
    : sorted;

  const pageStore = tx.objectStore('pages');
  const coverPages = await Promise.all(
    filtered.map((doc) =>
      doc.pageIds.length > 0 ? pageStore.get(doc.pageIds[0]) : Promise.resolve(undefined),
    ),
  );
  await tx.done;

  return filtered.map((doc, i) => ({
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    defaultFilter: doc.defaultFilter,
    pageCount: doc.pageIds.length,
    coverThumbBlob: coverPages[i]?.thumbBlob ?? null,
  }));
}

export async function getDocumentWithPages(
  documentId: string,
): Promise<{ document: DocumentRecord; pages: PageRecord[] } | null> {
  const db = await getDatabase();
  const document = await db.get('documents', documentId);
  if (!document) return null;

  const allPages = await db.getAllFromIndex('pages', 'documentId', documentId);
  const byId = new Map(allPages.map((p) => [p.id, p]));
  const orderedPages: PageRecord[] = [];
  for (const pageId of document.pageIds) {
    const page = byId.get(pageId);
    if (page) orderedPages.push(page);
  }
  return { document, pages: orderedPages };
}

export async function getDocumentsWithPages(
  documentIds: readonly string[],
): Promise<Array<{ document: DocumentRecord; pages: PageRecord[] }>> {
  if (documentIds.length === 0) return [];
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readonly');
  const docStore = tx.objectStore('documents');
  const pageStore = tx.objectStore('pages');
  const pageByDocIndex = pageStore.index('documentId');

  const results = await Promise.all(
    documentIds.map(async (documentId) => {
      const document = await docStore.get(documentId);
      if (!document) return null;
      const allPages = await pageByDocIndex.getAll(documentId);
      const byId = new Map(allPages.map((p) => [p.id, p]));
      const orderedPages: PageRecord[] = [];
      for (const pageId of document.pageIds) {
        const page = byId.get(pageId);
        if (page) orderedPages.push(page);
      }
      if (orderedPages.length === 0) return null;
      return { document, pages: orderedPages };
    }),
  );
  await tx.done;

  return results.filter(
    (entry): entry is { document: DocumentRecord; pages: PageRecord[] } => entry !== null,
  );
}

export async function deleteDocuments(documentIds: readonly string[]): Promise<void> {
  if (documentIds.length === 0) return;
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  const docStore = tx.objectStore('documents');
  const pageStore = tx.objectStore('pages');
  const pageByDocIndex = pageStore.index('documentId');

  for (const documentId of documentIds) {
    const pageKeys = await pageByDocIndex.getAllKeys(documentId);
    for (const key of pageKeys) {
      await pageStore.delete(key);
    }
    await docStore.delete(documentId);
  }
  await tx.done;
}

export async function renameDocument(documentId: string, newTitle: string): Promise<DocumentRecord | null> {
  const trimmed = newTitle.trim();
  if (!trimmed) return null;

  const db = await getDatabase();
  const tx = db.transaction('documents', 'readwrite');
  const doc = await tx.store.get(documentId);
  if (!doc) {
    await tx.done;
    return null;
  }
  const updated: DocumentRecord = {
    ...doc,
    title: trimmed,
    updatedAt: Date.now(),
  };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

export async function deleteDocument(documentId: string): Promise<void> {
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  const pageStore = tx.objectStore('pages');
  const pageKeys = await pageStore.index('documentId').getAllKeys(documentId);
  for (const key of pageKeys) {
    await pageStore.delete(key);
  }
  await tx.objectStore('documents').delete(documentId);
  await tx.done;
}

export async function addPagesToDocument(
  documentId: string,
  newPages: NewPageInput[],
): Promise<PageRecord[]> {
  if (newPages.length === 0) return [];
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  const docStore = tx.objectStore('documents');
  const pageStore = tx.objectStore('pages');

  const doc = await docStore.get(documentId);
  if (!doc) {
    await tx.done;
    throw new Error(`Dokumen tidak ditemukan: ${documentId}`);
  }

  const created: PageRecord[] = newPages.map((input) => ({
    id: input.id ?? generateId(),
    documentId,
    rawBlob: input.rawBlob,
    quadPoints: input.quadPoints,
    processedBlob: input.processedBlob,
    thumbBlob: input.thumbBlob,
    filterType: input.filterType,
    rotationDegrees: input.rotationDegrees,
    width: input.width,
    height: input.height,
  }));

  for (const page of created) {
    await pageStore.put(page);
  }

  const updatedDoc: DocumentRecord = {
    ...doc,
    pageIds: [...doc.pageIds, ...created.map((p) => p.id)],
    updatedAt: Date.now(),
  };
  await docStore.put(updatedDoc);
  await tx.done;
  return created;
}

export async function updatePage(
  pageId: string,
  patch: Partial<
    Pick<
      PageRecord,
      'quadPoints' | 'processedBlob' | 'thumbBlob' | 'filterType' | 'rotationDegrees' | 'width' | 'height'
    >
  >,
): Promise<PageRecord | null> {
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  const pageStore = tx.objectStore('pages');
  const docStore = tx.objectStore('documents');

  const existing = await pageStore.get(pageId);
  if (!existing) {
    await tx.done;
    return null;
  }

  const updated: PageRecord = {
    ...existing,
    ...patch,
  };
  await pageStore.put(updated);

  const doc = await docStore.get(existing.documentId);
  if (doc) {
    await docStore.put({ ...doc, updatedAt: Date.now() });
  }
  await tx.done;
  return updated;
}

export async function deletePage(
  documentId: string,
  pageId: string,
): Promise<{ documentDeleted: boolean; remainingPageIds: string[] }> {
  const db = await getDatabase();
  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  const docStore = tx.objectStore('documents');
  const pageStore = tx.objectStore('pages');

  const doc = await docStore.get(documentId);
  if (!doc) {
    await tx.done;
    return { documentDeleted: true, remainingPageIds: [] };
  }

  await pageStore.delete(pageId);
  const remainingPageIds = doc.pageIds.filter((id) => id !== pageId);

  if (remainingPageIds.length === 0) {
    // Cascade any stray pages and remove empty document so Home Library never shows 0-page broken entry
    const leftoverKeys = await pageStore.index('documentId').getAllKeys(documentId);
    for (const key of leftoverKeys) {
      await pageStore.delete(key);
    }
    await docStore.delete(documentId);
    await tx.done;
    return { documentDeleted: true, remainingPageIds: [] };
  }

  await docStore.put({
    ...doc,
    pageIds: remainingPageIds,
    updatedAt: Date.now(),
  });
  await tx.done;
  return { documentDeleted: false, remainingPageIds };
}

export async function reorderPages(documentId: string, orderedPageIds: string[]): Promise<DocumentRecord | null> {
  const db = await getDatabase();
  const tx = db.transaction('documents', 'readwrite');
  const doc = await tx.store.get(documentId);
  if (!doc) {
    await tx.done;
    return null;
  }

  const existingSet = new Set(doc.pageIds);
  const sanitizedOrder = orderedPageIds.filter((id) => existingSet.has(id));
  for (const id of doc.pageIds) {
    if (!sanitizedOrder.includes(id)) {
      sanitizedOrder.push(id);
    }
  }

  const updated: DocumentRecord = {
    ...doc,
    pageIds: sanitizedOrder,
    updatedAt: Date.now(),
  };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}
