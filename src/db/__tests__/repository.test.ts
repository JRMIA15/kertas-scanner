import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, resetDatabaseConnection } from '../database';
import {
  addPagesToDocument,
  createDocument,
  deleteDocument,
  deleteDocuments,
  deletePage,
  getDocumentsWithPages,
  getDocumentWithPages,
  listDocumentSummaries,
  renameDocument,
  reorderPages,
  updatePage,
} from '../repository';
import { defaultFallbackQuad } from '../../worker/geometry';

function makePageInput(label: string) {
  return {
    rawBlob: new Blob([`raw-${label}`], { type: 'image/jpeg' }),
    quadPoints: defaultFallbackQuad(),
    processedBlob: new Blob([`proc-${label}`], { type: 'image/jpeg' }),
    thumbBlob: new Blob([`thumb-${label}`], { type: 'image/jpeg' }),
    filterType: 'magic' as const,
    rotationDegrees: 0 as const,
    width: 1200,
    height: 1600,
  };
}

describe('IndexedDB repository', () => {
  beforeEach(async () => {
    await resetDatabaseConnection();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => resolve();
    });
  });

  it('creates, lists, searches, renames, reorders, updates, and deletes documents', async () => {
    const first = await createDocument({
      title: 'Faktur Pajak',
      pages: [makePageInput('1'), makePageInput('2')],
      now: 1000,
    });
    const second = await createDocument({
      title: 'KTP & KK',
      pages: [makePageInput('3')],
      now: 2000,
    });

    const all = await listDocumentSummaries();
    expect(all.map((d) => d.id)).toEqual([second.document.id, first.document.id]);
    expect(all[1].pageCount).toBe(2);

    const search = await listDocumentSummaries('faktur');
    expect(search).toHaveLength(1);
    expect(search[0].title).toBe('Faktur Pajak');

    await renameDocument(first.document.id, 'Faktur Pajak Januari');
    const renamed = await getDocumentWithPages(first.document.id);
    expect(renamed?.document.title).toBe('Faktur Pajak Januari');

    const [p1, p2] = first.pages;
    await reorderPages(first.document.id, [p2.id, p1.id]);
    const reordered = await getDocumentWithPages(first.document.id);
    expect(reordered?.pages.map((p) => p.id)).toEqual([p2.id, p1.id]);

    await updatePage(p1.id, { filterType: 'bw', rotationDegrees: 90 });
    const updated = await getDocumentWithPages(first.document.id);
    expect(updated?.pages.find((p) => p.id === p1.id)?.filterType).toBe('bw');
    expect(updated?.pages.find((p) => p.id === p1.id)?.rotationDegrees).toBe(90);

    await addPagesToDocument(first.document.id, [makePageInput('4')]);
    expect((await getDocumentWithPages(first.document.id))?.pages).toHaveLength(3);

    await deleteDocument(second.document.id);
    expect(await getDocumentWithPages(second.document.id)).toBeNull();
  });

  it('auto-deletes document when its last remaining page is deleted', async () => {
    const { document, pages } = await createDocument({
      title: 'Halaman Tunggal',
      pages: [makePageInput('only')],
    });

    const res = await deletePage(document.id, pages[0].id);
    expect(res.documentDeleted).toBe(true);
    expect(res.remainingPageIds).toEqual([]);
    expect(await getDocumentWithPages(document.id)).toBeNull();
    expect(await listDocumentSummaries()).toHaveLength(0);
  });

  it('loads and deletes multiple documents with their pages in batch helpers', async () => {
    const a = await createDocument({
      title: 'Dokumen A',
      pages: [makePageInput('a1'), makePageInput('a2')],
      now: 1000,
    });
    const b = await createDocument({
      title: 'Dokumen B',
      pages: [makePageInput('b1')],
      now: 2000,
    });
    const c = await createDocument({
      title: 'Dokumen C',
      pages: [makePageInput('c1')],
      now: 3000,
    });

    const fetched = await getDocumentsWithPages([c.document.id, a.document.id, 'missing-id']);
    expect(fetched.map((x) => x.document.id)).toEqual([c.document.id, a.document.id]);
    expect(fetched[0].pages).toHaveLength(1);
    expect(fetched[1].pages).toHaveLength(2);

    await deleteDocuments([a.document.id, c.document.id]);
    const remaining = await listDocumentSummaries();
    expect(remaining.map((d) => d.id)).toEqual([b.document.id]);
  });
});
