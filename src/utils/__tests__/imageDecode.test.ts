import { describe, expect, it, vi } from 'vitest';
import {
  blobToImageData,
  decodeImageToRawBlob,
  getImageBlobDimensions,
  isHeicFile,
  reencodeImageBlob,
  UnsupportedFormatError,
} from '../imageDecode';

describe('imageDecode & HEIC guard', () => {
  it('detects .heic and .heif files by extension or MIME type', () => {
    expect(isHeicFile({ name: 'IMG_001.HEIC', type: '' })).toBe(true);
    expect(isHeicFile({ name: 'photo.jpg', type: 'image/heic' })).toBe(true);
    expect(isHeicFile({ name: 'scan.heif', type: '' })).toBe(true);
    expect(isHeicFile({ name: 'scan.jpg', type: 'image/jpeg' })).toBe(false);
  });

  it('throws UnsupportedFormatError with clear Indonesian guidance when raw .heic fails browser decode', async () => {
    const origCreateImageBitmap = globalThis.createImageBitmap;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origImage = globalThis.Image;

    // Simulate desktop Chromium failing to decode raw HEIC
    globalThis.createImageBitmap = vi.fn().mockRejectedValue(new Error('Invalid image'));
    URL.createObjectURL = vi.fn(() => 'blob:mock-heic');
    URL.revokeObjectURL = vi.fn();

    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onerror?.(), 0);
      }
    }
    // @ts-expect-error test mock
    globalThis.Image = FailingImage;

    try {
      const heicFile = new File([new Uint8Array([1, 2, 3])], 'IMG_2026.heic', {
        type: 'image/heic',
      });
      await expect(decodeImageToRawBlob(heicFile)).rejects.toBeInstanceOf(
        UnsupportedFormatError,
      );
      await expect(decodeImageToRawBlob(heicFile)).rejects.toThrow(/HEIC/i);
    } finally {
      globalThis.createImageBitmap = origCreateImageBitmap;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      globalThis.Image = origImage;
    }
  });

  it('falls back safely in blobToImageData when createImageBitmap rejects imageOrientation option', async () => {
    const origCreateImageBitmap = globalThis.createImageBitmap;
    const origCreateElement = document.createElement.bind(document);
    const mockClose = vi.fn();

    globalThis.createImageBitmap = vi.fn(async (_blob: ImageBitmapSource, opts?: ImageBitmapOptions) => {
      if (opts?.imageOrientation) {
        throw new TypeError('Unsupported imageOrientation');
      }
      return { width: 80, height: 60, close: mockClose } as unknown as ImageBitmap;
    }) as unknown as typeof globalThis.createImageBitmap;

    const mockImageData = { width: 80, height: 60, data: new Uint8ClampedArray(80 * 60 * 4) } as ImageData;
    const drawImage = vi.fn();
    const getImageData = vi.fn(() => mockImageData);

    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage, getImageData }),
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    });

    try {
      const res = await blobToImageData(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
      expect(res.width).toBe(80);
      expect(res.height).toBe(60);
      expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(2);
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(mockClose).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.createImageBitmap = origCreateImageBitmap;
      createSpy.mockRestore();
    }
  });

  it('falls back to HTMLImageElement in getImageBlobDimensions and reencodeImageBlob when createImageBitmap fails', async () => {
    const origCreateImageBitmap = globalThis.createImageBitmap;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origImage = globalThis.Image;
    const origCreateElement = document.createElement.bind(document);

    globalThis.createImageBitmap = vi.fn().mockRejectedValue(new Error('No bitmap'));
    URL.createObjectURL = vi.fn(() => 'blob:mock-fallback');
    URL.revokeObjectURL = vi.fn();

    class MockImage {
      naturalWidth = 2400;
      naturalHeight = 1200;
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
        const mockCanvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toBlob: (cb: BlobCallback) => {
            cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }));
          },
        };
        return mockCanvas as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    });

    try {
      const dummy = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
      const dims = await getImageBlobDimensions(dummy);
      expect(dims).toEqual({ width: 2400, height: 1200 });

      const reencoded = await reencodeImageBlob(dummy, 1200, 0.7);
      expect(reencoded.width).toBe(1200);
      expect(reencoded.height).toBe(600);
      expect(reencoded.bytes.byteLength).toBe(4);
      expect(drawImage).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.createImageBitmap = origCreateImageBitmap;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      globalThis.Image = origImage;
      createSpy.mockRestore();
    }
  });
});
