import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import {
  A4_LONG_PT,
  A4_SHORT_PT,
  buildMergedPdfFile,
  buildMultiplePdfFiles,
  buildPdfDocument,
  computePdfPageLayout,
  deduplicatePdfFilenames,
  defaultPageBytesEncoder,
  sharePdfFilesNow,
} from '../pdfExport';
import type { PageRecord } from '../../types/scanner';
import { defaultFallbackQuad } from '../../worker/geometry';

// Minimal valid 1x1 JPEG bytes for pdf-lib embedding in Node/jsdom tests
const TINY_JPEG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
  0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04,
  0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
  0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d,
  0x0e, 0x12, 0x10, 0x0d, 0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10,
  0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f, 0x17, 0x18, 0x16, 0x14,
  0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x03, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0x37, 0xff, 0xd9,
]);

function makeMockPage(id: string, width: number, height: number): PageRecord {
  return {
    id,
    documentId: 'doc-1',
    rawBlob: new Blob([TINY_JPEG_BYTES], { type: 'image/jpeg' }),
    quadPoints: defaultFallbackQuad(),
    processedBlob: new Blob([TINY_JPEG_BYTES], { type: 'image/jpeg' }),
    thumbBlob: new Blob([TINY_JPEG_BYTES], { type: 'image/jpeg' }),
    filterType: 'magic',
    rotationDegrees: 0,
    width,
    height,
  };
}

describe('pdfExport service', () => {
  it('computes A4 portrait and landscape fit-to-page layouts without distortion', () => {
    const portrait = computePdfPageLayout(1000, 2000);
    expect(portrait.pageWidth).toBe(A4_SHORT_PT);
    expect(portrait.pageHeight).toBe(A4_LONG_PT);
    expect(portrait.drawHeight).toBeCloseTo(A4_LONG_PT, 2);
    expect(portrait.drawWidth / portrait.drawHeight).toBeCloseTo(0.5, 4);

    const landscape = computePdfPageLayout(2000, 1000);
    expect(landscape.pageWidth).toBe(A4_LONG_PT);
    expect(landscape.pageHeight).toBe(A4_SHORT_PT);
    expect(landscape.drawWidth).toBeCloseTo(A4_LONG_PT, 2);
    expect(landscape.drawWidth / landscape.drawHeight).toBeCloseTo(2, 4);
  });

  it('builds a valid multi-page PDF handling mixed portrait and landscape pages', async () => {
    const pages = [makeMockPage('p1', 1200, 1600), makeMockPage('p2', 1800, 1200)];
    const progressCalls: Array<[number, number]> = [];

    const pdfBytes = await buildPdfDocument(
      pages,
      'Dokumen Campuran',
      'balanced',
      (cur, total) => progressCalls.push([cur, total]),
      async (page) => ({
        bytes: TINY_JPEG_BYTES,
        width: page.width,
        height: page.height,
      }),
    );

    expect(progressCalls).toEqual([
      [1, 2],
      [2, 2],
    ]);

    const parsed = await PDFDocument.load(pdfBytes);
    expect(parsed.getTitle()).toBe('Dokumen Campuran');
    expect(parsed.getPageCount()).toBe(2);

    const p1Size = parsed.getPage(0).getSize();
    const p2Size = parsed.getPage(1).getSize();
    expect(p1Size.width).toBeCloseTo(A4_SHORT_PT, 1);
    expect(p1Size.height).toBeCloseTo(A4_LONG_PT, 1);
    expect(p2Size.width).toBeCloseTo(A4_LONG_PT, 1);
    expect(p2Size.height).toBeCloseTo(A4_SHORT_PT, 1);
  });

  it('downscales via HTMLImageElement fallback when createImageBitmap throws in defaultPageBytesEncoder', async () => {
    const origCreateImageBitmap = globalThis.createImageBitmap;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origImage = globalThis.Image;
    const origCreateElement = document.createElement.bind(document);

    globalThis.createImageBitmap = vi.fn().mockRejectedValue(new Error('iOS bitmap fail'));
    URL.createObjectURL = vi.fn(() => 'blob:mock-pdf-img');
    URL.revokeObjectURL = vi.fn();

    class MockImage {
      naturalWidth = 2000;
      naturalHeight = 1000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    // @ts-expect-error test mock
    globalThis.Image = MockImage;

    const drawImage = vi.fn();
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toBlob: (cb: BlobCallback) => {
            cb(new Blob([TINY_JPEG_BYTES], { type: 'image/jpeg' }));
          },
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    });

    try {
      const page = makeMockPage('p-fallback', 2000, 1000);
      const res = await defaultPageBytesEncoder(page, 1240, 0.68);
      expect(res.width).toBe(1240);
      expect(res.height).toBe(620);
      expect(res.bytes.byteLength).toBe(TINY_JPEG_BYTES.byteLength);
      expect(drawImage).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.createImageBitmap = origCreateImageBitmap;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      globalThis.Image = origImage;
      createSpy.mockRestore();
    }
  });

  it('deduplicates PDF filenames and builds separate or merged PDF files cleanly', async () => {
    expect(deduplicatePdfFilenames(['Faktur', 'Faktur', 'KTP', 'Faktur (2)'])).toEqual([
      'Faktur.pdf',
      'Faktur (2).pdf',
      'KTP.pdf',
      'Faktur (2) (2).pdf',
    ]);

    const docs = [
      { title: 'Faktur', pages: [makeMockPage('p1', 1000, 1400)] },
      { title: 'Faktur', pages: [makeMockPage('p2', 1200, 1600), makeMockPage('p3', 1600, 1200)] },
    ];
    const progress: Array<[number, number]> = [];
    const encoder = async (page: PageRecord) => ({
      bytes: TINY_JPEG_BYTES,
      width: page.width,
      height: page.height,
    });

    const separate = await buildMultiplePdfFiles(
      docs,
      'balanced',
      (cur, tot) => progress.push([cur, tot]),
      encoder,
    );
    expect(separate.map((f) => f.filename)).toEqual(['Faktur.pdf', 'Faktur (2).pdf']);
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);

    const merged = await buildMergedPdfFile(docs, 'Gabungan Test', 'balanced', undefined, encoder);
    expect(merged.filename).toBe('Gabungan Test.pdf');
    const parsed = await PDFDocument.load(merged.bytes);
    expect(parsed.getPageCount()).toBe(3);
  });

  it('reports gesture-expired and cancelled outcomes explicitly in sharePdfFilesNow', async () => {
    const origShare = navigator.share;
    const origCanShare = navigator.canShare;

    const sample = {
      filename: 'Doc.pdf',
      title: 'Doc',
      bytes: new Uint8Array([1, 2, 3]),
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }),
      file: new File([new Uint8Array([1, 2, 3])], 'Doc.pdf', { type: 'application/pdf' }),
    };

    try {
      Object.defineProperty(navigator, 'canShare', {
        configurable: true,
        value: vi.fn(() => true),
      });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: vi.fn().mockRejectedValue(new DOMException('Gesture expired', 'NotAllowedError')),
      });
      expect(await sharePdfFilesNow([sample], 'Doc')).toBe('gesture-expired');

      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: vi.fn().mockRejectedValue(new DOMException('User cancelled', 'AbortError')),
      });
      expect(await sharePdfFilesNow([sample], 'Doc')).toBe('cancelled');
    } finally {
      Object.defineProperty(navigator, 'share', { configurable: true, value: origShare });
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: origCanShare });
    }
  });
});
