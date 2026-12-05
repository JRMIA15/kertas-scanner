import {
  addPagesToDocument,
  createDocument,
  getDocumentWithPages,
} from '../db/repository';
import { useAppStore } from '../store/useAppStore';
import type { FilterType, QuadPoints } from '../types/scanner';
import { decodeImageToRawBlob } from '../utils/imageDecode';
import { defaultFallbackQuad } from '../worker/geometry';
import { opencvClient } from '../worker/client';

async function detectWithTimeout(
  rawBlob: Blob,
  timeoutMs = 10_000,
): Promise<{ quad: QuadPoints; detected: boolean } | null> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      opencvClient.detectQuadFromBlob(rawBlob),
      new Promise<null>((resolve) => {
        timer = window.setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  }
}

export async function openSingleImageInCrop(
  input: Blob | File,
  options?: {
    appendToDocId?: string;
    fallbackQuad?: QuadPoints | null;
    preDecoded?: { blob: Blob; width: number; height: number };
  },
): Promise<boolean> {
  const store = useAppStore.getState();
  store.setGlobalError(null);
  store.setBatchProgress({ label: 'Menyiapkan foto...', current: 1, total: 1 });

  try {
    const { blob: rawBlob, width, height } = options?.preDecoded
      ? options.preDecoded
      : await decodeImageToRawBlob(input);
    const detected = await detectWithTimeout(rawBlob, 10_000);
    const initialQuad =
      detected?.detected
        ? detected.quad
        : (options?.fallbackQuad ?? detected?.quad ?? defaultFallbackQuad());

    store.setScreen({
      name: 'crop',
      mode: 'new-single',
      documentId: options?.appendToDocId,
      rawBlob,
      rawWidth: width,
      rawHeight: height,
      initialQuad,
    });
    return true;
  } catch (err) {
    store.setGlobalError(
      err instanceof Error ? err.message : 'Gagal membaca file gambar.',
    );
    return false;
  } finally {
    store.setBatchProgress(null);
  }
}

export async function handleImportedFiles(
  fileList: FileList | File[],
  appendToDocId?: string,
): Promise<void> {
  const files = Array.from(fileList);
  if (files.length === 0) return;

  const store = useAppStore.getState();
  store.setGlobalError(null);

  if (files.length === 1) {
    await openSingleImageInCrop(files[0], { appendToDocId });
    return;
  }

  // Multi-photo batch import: process sequentially 1 page at a time to protect Safari iOS RAM
  let targetDocId = appendToDocId;
  let defaultFilter: FilterType = 'magic';
  if (targetDocId) {
    const existing = await getDocumentWithPages(targetDocId);
    if (existing) {
      defaultFilter = existing.document.defaultFilter;
    }
  }

  let firstNewPageId: string | undefined;
  const skippedErrors: string[] = [];

  try {
    for (let i = 0; i < files.length; i++) {
      store.setBatchProgress({
        label: `Memproses foto ${i + 1} dari ${files.length}...`,
        current: i + 1,
        total: files.length,
      });

      try {
        const { blob: rawBlob } = await decodeImageToRawBlob(files[i]);
        const processed = await opencvClient.processRawPage({
          rawBlob,
          filterType: defaultFilter,
          rotationDegrees: 0,
        });

        const pageInput = {
          rawBlob,
          quadPoints: processed.quad,
          processedBlob: processed.processedBlob,
          thumbBlob: processed.thumbBlob ?? processed.processedBlob,
          filterType: defaultFilter,
          rotationDegrees: 0 as const,
          width: processed.width,
          height: processed.height,
        };

        if (!targetDocId) {
          const created = await createDocument({
            defaultFilter,
            pages: [pageInput],
          });
          targetDocId = created.document.id;
          firstNewPageId = created.pages[0]?.id;
        } else {
          const added = await addPagesToDocument(targetDocId, [pageInput]);
          if (!firstNewPageId) {
            firstNewPageId = added[0]?.id;
          }
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Format tidak didukung';
        skippedErrors.push(`${files[i].name}: ${reason}`);
      }
    }
  } finally {
    store.setBatchProgress(null);
  }

  if (skippedErrors.length > 0) {
    store.setGlobalError(skippedErrors[0]);
  }

  if (targetDocId) {
    store.setScreen({
      name: 'editor',
      documentId: targetDocId,
      initialPageId: firstNewPageId,
    });
  }
}
