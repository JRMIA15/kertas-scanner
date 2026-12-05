import { PDFDocument } from 'pdf-lib';
import type { ExportPreset, PageRecord } from '../types/scanner';
import { sanitizePdfFilename } from '../utils/filename';
import { reencodeImageBlob } from '../utils/imageDecode';

export const A4_SHORT_PT = 595.28;
export const A4_LONG_PT = 841.89;

export const EXPORT_PRESET_CONFIG: Record<
  ExportPreset,
  { label: string; description: string; maxLongSide: number; jpegQuality: number }
> = {
  compact: {
    label: 'Ringkas',
    description: '150 DPI, file kecil untuk WhatsApp (~100 KB/hal)',
    maxLongSide: 1240,
    jpegQuality: 0.68,
  },
  balanced: {
    label: 'Seimbang',
    description: '200 DPI, teks jelas dan ukuran pas (Rekomendasi)',
    maxLongSide: 1654,
    jpegQuality: 0.8,
  },
  high: {
    label: 'Tinggi',
    description: '250 DPI, resolusi cetak (~500 KB/hal)',
    maxLongSide: 2048,
    jpegQuality: 0.88,
  },
};

export interface PdfPageLayout {
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

export function computePdfPageLayout(imgWidth: number, imgHeight: number): PdfPageLayout {
  const isLandscape = imgWidth > imgHeight;
  const pageWidth = isLandscape ? A4_LONG_PT : A4_SHORT_PT;
  const pageHeight = isLandscape ? A4_SHORT_PT : A4_LONG_PT;

  const safeW = Math.max(1, imgWidth);
  const safeH = Math.max(1, imgHeight);
  const scale = Math.min(pageWidth / safeW, pageHeight / safeH);
  const drawWidth = safeW * scale;
  const drawHeight = safeH * scale;
  const drawX = (pageWidth - drawWidth) / 2;
  const drawY = (pageHeight - drawHeight) / 2;

  return { pageWidth, pageHeight, drawX, drawY, drawWidth, drawHeight };
}

export type PageBytesEncoder = (
  page: PageRecord,
  maxLongSide: number,
  jpegQuality: number,
) => Promise<{ bytes: Uint8Array; width: number; height: number }>;

export async function defaultPageBytesEncoder(
  page: PageRecord,
  maxLongSide: number,
  jpegQuality: number,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const longSide = Math.max(page.width, page.height);
  if (longSide <= maxLongSide && jpegQuality >= 0.86) {
    const buf = await page.processedBlob.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      width: page.width,
      height: page.height,
    };
  }

  return reencodeImageBlob(page.processedBlob, maxLongSide, jpegQuality);
}

export async function buildPdfDocument(
  pages: readonly PageRecord[],
  title: string,
  preset: ExportPreset,
  onProgress?: (current: number, total: number) => void,
  encodePage: PageBytesEncoder = defaultPageBytesEncoder,
): Promise<Uint8Array> {
  if (pages.length === 0) {
    throw new Error('Tidak ada halaman untuk diekspor.');
  }

  const config = EXPORT_PRESET_CONFIG[preset];
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(title.trim() || 'Dokumen Pindai');
  pdfDoc.setCreator('Kertas');
  pdfDoc.setProducer('Kertas Offline Scanner');

  const total = pages.length;
  for (let i = 0; i < total; i++) {
    onProgress?.(i + 1, total);
    const { bytes, width, height } = await encodePage(
      pages[i],
      config.maxLongSide,
      config.jpegQuality,
    );
    const jpgImage = await pdfDoc.embedJpg(bytes);
    const layout = computePdfPageLayout(width, height);
    const pdfPage = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
    pdfPage.drawImage(jpgImage, {
      x: layout.drawX,
      y: layout.drawY,
      width: layout.drawWidth,
      height: layout.drawHeight,
    });
  }

  return pdfDoc.save();
}

export interface ExportDocumentInput {
  title: string;
  pages: readonly PageRecord[];
}

export interface BuiltPdfFile {
  filename: string;
  title: string;
  bytes: Uint8Array;
  file: File;
  blob: Blob;
}

export function bytesToPdfBlob(pdfBytes: Uint8Array): Blob {
  const blobPart: BlobPart =
    pdfBytes.buffer instanceof ArrayBuffer &&
    pdfBytes.byteOffset === 0 &&
    pdfBytes.byteLength === pdfBytes.buffer.byteLength
      ? pdfBytes.buffer
      : new Uint8Array(pdfBytes);
  return new Blob([blobPart], { type: 'application/pdf' });
}

export function deduplicatePdfFilenames(titles: readonly string[]): string[] {
  const used = new Map<string, number>();
  return titles.map((title) => {
    const clean = sanitizePdfFilename(title);
    const stem = clean.replace(/\.pdf$/i, '');
    const key = clean.toLowerCase();
    const count = used.get(key) ?? 0;
    used.set(key, count + 1);
    if (count === 0) {
      return clean;
    }
    let suffix = count + 1;
    let candidate = `${stem} (${suffix}).pdf`;
    while (used.has(candidate.toLowerCase())) {
      suffix += 1;
      candidate = `${stem} (${suffix}).pdf`;
    }
    used.set(candidate.toLowerCase(), 1);
    return candidate;
  });
}

export async function buildPdfFile(
  pages: readonly PageRecord[],
  title: string,
  preset: ExportPreset,
  onProgress?: (current: number, total: number) => void,
  encodePage: PageBytesEncoder = defaultPageBytesEncoder,
  filenameOverride?: string,
): Promise<BuiltPdfFile> {
  const filename = filenameOverride ?? sanitizePdfFilename(title);
  const bytes = await buildPdfDocument(pages, title, preset, onProgress, encodePage);
  const blob = bytesToPdfBlob(bytes);
  const file = new File([blob], filename, { type: 'application/pdf' });
  return {
    filename,
    title: title.trim() || filename.replace(/\.pdf$/i, ''),
    bytes,
    file,
    blob,
  };
}

export async function buildMergedPdfFile(
  docs: readonly ExportDocumentInput[],
  mergedTitle: string,
  preset: ExportPreset,
  onProgress?: (current: number, total: number) => void,
  encodePage: PageBytesEncoder = defaultPageBytesEncoder,
): Promise<BuiltPdfFile> {
  const combinedPages = docs.flatMap((doc) => doc.pages);
  const fallbackTitle = docs[0]?.title ?? `Gabungan_${docs.length}_Dokumen`;
  const effectiveTitle = mergedTitle.trim() || fallbackTitle;
  return buildPdfFile(combinedPages, effectiveTitle, preset, onProgress, encodePage);
}

export async function buildMultiplePdfFiles(
  docs: readonly ExportDocumentInput[],
  preset: ExportPreset,
  onProgress?: (current: number, total: number) => void,
  encodePage: PageBytesEncoder = defaultPageBytesEncoder,
): Promise<BuiltPdfFile[]> {
  if (docs.length === 0) {
    throw new Error('Tidak ada dokumen untuk diekspor.');
  }
  const filenames = deduplicatePdfFilenames(docs.map((d) => d.title));
  const totalPages = Math.max(
    1,
    docs.reduce((sum, doc) => sum + doc.pages.length, 0),
  );
  let completedPages = 0;
  const outputs: BuiltPdfFile[] = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const built = await buildPdfFile(
      doc.pages,
      doc.title,
      preset,
      (cur) => {
        onProgress?.(completedPages + cur, totalPages);
      },
      encodePage,
      filenames[i],
    );
    completedPages += doc.pages.length;
    outputs.push(built);
  }
  return outputs;
}

export function canUseNativeFileShare(titleOrFileCount: string | number = 1): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const count =
      typeof titleOrFileCount === 'number'
        ? Math.max(1, Math.min(10, Math.round(titleOrFileCount)))
        : 1;
    const probeFiles = Array.from({ length: count }, (_, idx) => {
      const name =
        typeof titleOrFileCount === 'string' && idx === 0
          ? sanitizePdfFilename(titleOrFileCount)
          : `kertas-probe-${idx + 1}.pdf`;
      return new File([new Uint8Array([0])], name, { type: 'application/pdf' });
    });
    return navigator.canShare({ files: probeFiles });
  } catch {
    return false;
  }
}

export type NativeShareOutcome = 'shared' | 'cancelled' | 'gesture-expired' | 'unsupported';

export async function sharePdfFilesNow(
  files: readonly BuiltPdfFile[],
  shareTitle: string,
): Promise<NativeShareOutcome> {
  if (
    files.length === 0 ||
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return 'unsupported';
  }

  const fileList = files.map((item) => item.file);
  try {
    if (!navigator.canShare({ files: fileList })) {
      return 'unsupported';
    }
    await navigator.share({
      files: fileList,
      title: shareTitle.trim() || files[0].title,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') {
        return 'cancelled';
      }
      if (err.name === 'NotAllowedError') {
        return 'gesture-expired';
      }
    }
    return 'unsupported';
  }
}

export async function downloadPdfFiles(files: readonly BuiltPdfFile[]): Promise<void> {
  for (let i = 0; i < files.length; i++) {
    const item = files[i];
    const url = URL.createObjectURL(item.blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = item.filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 15_000);
    if (i < files.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

export async function shareOrDownloadPdf(
  pdfBytes: Uint8Array,
  title: string,
  mode: 'share' | 'download',
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const filename = sanitizePdfFilename(title);
  const blob = bytesToPdfBlob(pdfBytes);
  const file = new File([blob], filename, { type: 'application/pdf' });
  const built: BuiltPdfFile = {
    filename,
    title: title.trim() || filename.replace(/\.pdf$/i, ''),
    bytes: pdfBytes,
    file,
    blob,
  };

  if (mode === 'share') {
    const outcome = await sharePdfFilesNow([built], title);
    if (outcome === 'shared') return 'shared';
    if (outcome === 'cancelled') return 'cancelled';
  }

  await downloadPdfFiles([built]);
  return 'downloaded';
}
