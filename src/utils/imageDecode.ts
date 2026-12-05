import type { RotationDegrees } from '../types/scanner';

export class UnsupportedFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedFormatError';
  }
}

export function isHeicFile(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    type === 'image/heic' ||
    type === 'image/heif' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

function fitDimensions(
  width: number,
  height: number,
  maxLongSide: number,
): { width: number; height: number } {
  const longSide = Math.max(width, height);
  if (longSide <= maxLongSide) {
    return { width, height };
  }
  const scale = maxLongSide / longSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Gagal memuat gambar'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Gagal mengonversi gambar ke JPEG'));
        }
      },
      'image/jpeg',
      quality,
    );
  });
}

async function createBitmapSafe(blob: Blob): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') {
    return null;
  }
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    try {
      return await createImageBitmap(blob);
    } catch {
      return null;
    }
  }
}

/**
 * Decodes a Blob via createImageBitmap with EXIF orientation normalization,
 * falling back to HTMLImageElement, and guarantees bitmap disposal.
 */
export async function withDecodedImageSource<T>(
  blob: Blob,
  fn: (source: ImageBitmap | HTMLImageElement, width: number, height: number) => Promise<T> | T,
): Promise<T> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createBitmapSafe(blob);
    if (bitmap) {
      if (bitmap.width <= 0 || bitmap.height <= 0) {
        throw new UnsupportedFormatError('Dimensi gambar tidak valid.');
      }
      return await fn(bitmap, bitmap.width, bitmap.height);
    }

    const img = await loadImageElement(blob);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) {
      throw new UnsupportedFormatError('Dimensi gambar tidak valid.');
    }
    return await fn(img, width, height);
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

export async function getImageBlobDimensions(
  blob: Blob,
): Promise<{ width: number; height: number }> {
  return withDecodedImageSource(blob, (_src, width, height) => ({ width, height }));
}

export async function rotateImageBlob(
  blob: Blob,
  degrees: RotationDegrees,
  quality = 0.9,
): Promise<{ blob: Blob; width: number; height: number }> {
  return withDecodedImageSource(blob, async (source, srcW, srcH) => {
    const swap = degrees === 90 || degrees === 270;
    const dstW = swap ? srcH : srcW;
    const dstH = swap ? srcW : srcH;
    const canvas = document.createElement('canvas');
    try {
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context tidak tersedia');

      ctx.translate(dstW / 2, dstH / 2);
      ctx.rotate((degrees * Math.PI) / 180);
      ctx.drawImage(source, -srcW / 2, -srcH / 2);

      const rotatedBlob = await canvasToJpegBlob(canvas, quality);
      return { blob: rotatedBlob, width: dstW, height: dstH };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  });
}

export async function reencodeImageBlob(
  blob: Blob,
  maxLongSide: number,
  quality: number,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  return withDecodedImageSource(blob, async (source, srcW, srcH) => {
    const target = fitDimensions(srcW, srcH, maxLongSide);
    const canvas = document.createElement('canvas');
    try {
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context tidak tersedia');
      ctx.drawImage(source, 0, 0, target.width, target.height);
      const outBlob = await canvasToJpegBlob(canvas, quality);
      return {
        bytes: new Uint8Array(await outBlob.arrayBuffer()),
        width: target.width,
        height: target.height,
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  });
}

/**
 * Decodes an image File/Blob with EXIF orientation normalization, downscales to maxLongSide,
 * and returns a clean JPEG rawBlob ready for IndexedDB storage.
 */
export async function decodeImageToRawBlob(
  input: Blob | File,
  maxLongSide = 2048,
  quality = 0.88,
): Promise<{ blob: Blob; width: number; height: number }> {
  const fileLike = input instanceof File ? input : null;

  const canvas = document.createElement('canvas');
  let bitmap: ImageBitmap | null = null;

  try {
    bitmap = await createBitmapSafe(input);

    if (bitmap) {
      const target = fitDimensions(bitmap.width, bitmap.height, maxLongSide);
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D context tidak tersedia');
      }
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);
      const blob = await canvasToJpegBlob(canvas, quality);
      return { blob, width: target.width, height: target.height };
    }

    let img: HTMLImageElement;
    try {
      img = await loadImageElement(input);
    } catch {
      if (fileLike && isHeicFile(fileLike)) {
        throw new UnsupportedFormatError(
          `File HEIC (${fileLike.name}) tidak bisa dibuka di browser ini. Pilih foto lewat Galeri HP atau ubah ke JPG/PNG dulu.`,
        );
      }
      throw new UnsupportedFormatError(
        'File gambar tidak bisa dibaca atau rusak. Pakai format JPG, PNG, atau WebP.',
      );
    }

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW <= 0 || srcH <= 0) {
      throw new UnsupportedFormatError('Dimensi gambar tidak valid.');
    }

    const target = fitDimensions(srcW, srcH, maxLongSide);
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context tidak tersedia');
    }
    ctx.drawImage(img, 0, 0, target.width, target.height);
    const blob = await canvasToJpegBlob(canvas, quality);
    return { blob, width: target.width, height: target.height };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function blobToImageData(
  blob: Blob,
  maxLongSide?: number,
): Promise<ImageData> {
  const canvas = document.createElement('canvas');
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createBitmapSafe(blob);
    if (bitmap) {
      const target = maxLongSide
        ? fitDimensions(bitmap.width, bitmap.height, maxLongSide)
        : { width: bitmap.width, height: bitmap.height };
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context tidak tersedia');
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);
      return ctx.getImageData(0, 0, target.width, target.height);
    }

    const img = await loadImageElement(blob);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const target = maxLongSide
      ? fitDimensions(srcW, srcH, maxLongSide)
      : { width: srcW, height: srcH };
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context tidak tersedia');
    ctx.drawImage(img, 0, 0, target.width, target.height);
    return ctx.getImageData(0, 0, target.width, target.height);
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function imageDataToJpegBlob(
  rgbaBuffer: ArrayBuffer,
  width: number,
  height: number,
  quality = 0.88,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context tidak tersedia');
    const clamped = new Uint8ClampedArray(rgbaBuffer);
    const imgData = new ImageData(clamped, width, height);
    ctx.putImageData(imgData, 0, 0);
    return await canvasToJpegBlob(canvas, quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
