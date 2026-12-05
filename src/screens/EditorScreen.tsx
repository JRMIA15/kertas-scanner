import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  deletePage,
  getDocumentWithPages,
  renameDocument,
  reorderPages,
  updatePage,
} from '../db/repository';
import { handleImportedFiles } from '../services/capturePipeline';
import { useAppStore } from '../store/useAppStore';
import type {
  DocumentRecord,
  FilterType,
  PageRecord,
} from '../types/scanner';
import { getImageBlobDimensions } from '../utils/imageDecode';
import { useObjectUrl } from '../utils/objectUrl';
import { opencvClient } from '../worker/client';
import { nextRotation } from '../worker/geometry';
import { ExportSheet } from '../components/ExportSheet';
import {
  BackArrowIcon,
  CameraLensIcon,
  CheckIcon,
  CropCornersIcon,
  EditPencilIcon,
  FlatbedSheetIcon,
  ForwardArrowIcon,
  GalleryImportIcon,
  PlusIcon,
  ReorderGridIcon,
  RotateCwIcon,
  ScanFrameIcon,
  ShareDocIcon,
  TrashIcon,
} from '../components/Icons';
import { Modal } from '../components/Modal';
import { ReorderModal } from '../components/ReorderModal';
import { ThemeToggle } from '../components/ThemeToggle';

interface EditorScreenProps {
  documentId: string;
  initialPageId?: string;
}

const FILTER_OPTIONS: Array<{ id: FilterType; label: string }> = [
  { id: 'magic', label: 'Magic Scan' },
  { id: 'bw', label: 'B&W' },
  { id: 'grayscale', label: 'Grayscale' },
  { id: 'original', label: 'Original' },
];

interface StripThumbProps {
  page: PageRecord;
  index: number;
  active: boolean;
  onSelect: () => void;
}

const StripThumb: React.FC<StripThumbProps> = ({
  page,
  index,
  active,
  onSelect,
}) => {
  const thumbUrl = useObjectUrl(page.thumbBlob);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`Pilih halaman ${index + 1}`}
      aria-current={active ? 'page' : undefined}
      className={`motion-transition relative h-16 w-12 shrink-0 overflow-hidden rounded-md border-2 bg-white ${
        active
          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/30'
          : 'border-[var(--divider)] opacity-80 hover:opacity-100'
      }`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={`Miniatur halaman ${index + 1}`}
          width={48}
          height={64}
          className="h-full w-full object-cover"
        />
      ) : null}
      <span
        className={`font-mono-meta absolute bottom-0.5 right-0.5 rounded px-1 text-[10px] font-bold ${
          active
            ? 'bg-[var(--accent)] text-white'
            : 'bg-black/75 text-white'
        }`}
      >
        {index + 1}
      </span>
    </button>
  );
};

export const EditorScreen: React.FC<EditorScreenProps> = ({
  documentId,
  initialPageId,
}) => {
  const setScreen = useAppStore((s) => s.setScreen);
  const goHome = useAppStore((s) => s.goHome);
  const setGlobalError = useAppStore((s) => s.setGlobalError);

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [pages, setPages] = useState<PageRecord[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [zoomLevel, setZoomLevel] = useState<1 | 1.75 | 2.5>(1);
  const [processingPage, setProcessingPage] = useState(false);
  const [applyAllProgress, setApplyAllProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [reorderOpen, setReorderOpen] = useState(false);
  const [addPageOpen, setAddPageOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const filterReqIdRef = useRef(0);
  const mountedRef = useRef(true);
  const touchStartXRef = useRef<number | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const loadDocument = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getDocumentWithPages(documentId);
      if (!result || result.pages.length === 0) {
        goHome();
        return;
      }
      setDoc(result.document);
      setPages(result.pages);
      if (initialPageId) {
        const idx = result.pages.findIndex((p) => p.id === initialPageId);
        if (idx >= 0) setActiveIndex(idx);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Gagal memuat dokumen dari penyimpanan lokal.',
      );
    } finally {
      setLoading(false);
    }
  }, [documentId, initialPageId, goHome]);

  useEffect(() => {
    mountedRef.current = true;
    void loadDocument();
    return () => {
      mountedRef.current = false;
    };
  }, [loadDocument]);

  const activePage = pages[activeIndex] ?? pages[0] ?? null;
  const previewUrl = useObjectUrl(activePage?.processedBlob);

  const handleSelectFilter = async (filterType: FilterType) => {
    if (!activePage || processingPage) return;
    if (activePage.filterType === filterType) return;

    const prevPage = activePage;
    const reqId = ++filterReqIdRef.current;
    setProcessingPage(true);

    try {
      // Fast preview pass (<= 1024px) for snappy feedback, followed by full-res pass (<= 2048px)
      const previewRes = await opencvClient.refilterRawPage({
        rawBlob: prevPage.rawBlob,
        quad: prevPage.quadPoints,
        filterType,
        rotationDegrees: prevPage.rotationDegrees,
        maxLongSide: 1024,
        generateThumb: false,
      });
      if (!mountedRef.current || filterReqIdRef.current !== reqId) return;

      setPages((prev) =>
        prev.map((p) =>
          p.id === prevPage.id
            ? { ...p, filterType, processedBlob: previewRes.processedBlob }
            : p,
        ),
      );

      const fullRes = await opencvClient.refilterRawPage({
        rawBlob: prevPage.rawBlob,
        quad: prevPage.quadPoints,
        filterType,
        rotationDegrees: prevPage.rotationDegrees,
        maxLongSide: 2048,
        generateThumb: true,
      });
      if (!mountedRef.current || filterReqIdRef.current !== reqId) return;

      const updated = await updatePage(prevPage.id, {
        filterType,
        processedBlob: fullRes.processedBlob,
        thumbBlob: fullRes.thumbBlob ?? fullRes.processedBlob,
        width: fullRes.width,
        height: fullRes.height,
      });
      if (mountedRef.current && updated) {
        setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      }
    } catch (err) {
      if (mountedRef.current) {
        setPages((prev) => prev.map((p) => (p.id === prevPage.id ? prevPage : p)));
        setGlobalError(
          err instanceof Error ? err.message : 'Gagal menerapkan filter ke halaman.',
        );
      }
    } finally {
      if (mountedRef.current && filterReqIdRef.current === reqId) {
        setProcessingPage(false);
      }
    }
  };

  const handleApplyFilterToAll = async () => {
    if (!activePage || pages.length === 0 || applyAllProgress || processingPage) return;
    const targetFilter = activePage.filterType;
    setApplyAllProgress({ current: 1, total: pages.length });

    try {
      const nextPages: PageRecord[] = [...pages];
      for (let i = 0; i < pages.length; i++) {
        if (!mountedRef.current) return;
        setApplyAllProgress({ current: i + 1, total: pages.length });
        const page = pages[i];
        if (page.filterType === targetFilter) continue;

        const fullRes = await opencvClient.refilterRawPage({
          rawBlob: page.rawBlob,
          quad: page.quadPoints,
          filterType: targetFilter,
          rotationDegrees: page.rotationDegrees,
          maxLongSide: 2048,
          generateThumb: true,
        });
        if (!mountedRef.current) return;

        const updated = await updatePage(page.id, {
          filterType: targetFilter,
          processedBlob: fullRes.processedBlob,
          thumbBlob: fullRes.thumbBlob ?? fullRes.processedBlob,
          width: fullRes.width,
          height: fullRes.height,
        });
        if (updated) {
          nextPages[i] = updated;
        }
      }
      if (mountedRef.current) {
        setPages(nextPages);
      }
    } catch (err) {
      if (mountedRef.current) {
        setGlobalError(
          err instanceof Error
            ? err.message
            : 'Gagal menerapkan filter ke semua halaman.',
        );
      }
    } finally {
      if (mountedRef.current) {
        setApplyAllProgress(null);
      }
    }
  };

  const handleRotate = async () => {
    if (!activePage || processingPage || applyAllProgress) return;
    setProcessingPage(true);
    try {
      const rotatedDeg = nextRotation(activePage.rotationDegrees);
      const fullRes = await opencvClient.refilterRawPage({
        rawBlob: activePage.rawBlob,
        quad: activePage.quadPoints,
        filterType: activePage.filterType,
        rotationDegrees: rotatedDeg,
        maxLongSide: 2048,
        generateThumb: true,
      });

      const updated = await updatePage(activePage.id, {
        rotationDegrees: rotatedDeg,
        processedBlob: fullRes.processedBlob,
        thumbBlob: fullRes.thumbBlob ?? fullRes.processedBlob,
        width: fullRes.width,
        height: fullRes.height,
      });
      if (mountedRef.current && updated) {
        setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      }
    } catch (err) {
      if (mountedRef.current) {
        setGlobalError(
          err instanceof Error ? err.message : 'Gagal memutar halaman dokumen.',
        );
      }
    } finally {
      if (mountedRef.current) {
        setProcessingPage(false);
      }
    }
  };

  const handleOpenCrop = async () => {
    if (!activePage || !doc || processingPage || applyAllProgress) return;
    let rawW = activePage.width;
    let rawH = activePage.height;
    try {
      const dims = await getImageBlobDimensions(activePage.rawBlob);
      rawW = dims.width;
      rawH = dims.height;
    } catch {
      // Fall back to stored dimensions
    }
    setScreen({
      name: 'crop',
      mode: 're-crop',
      documentId: doc.id,
      pageId: activePage.id,
      rawBlob: activePage.rawBlob,
      rawWidth: rawW,
      rawHeight: rawH,
      initialQuad: activePage.quadPoints,
      initialRotation: activePage.rotationDegrees,
    });
  };

  const handleDeleteCurrentPage = async () => {
    if (!doc || !activePage) return;
    try {
      const res = await deletePage(doc.id, activePage.id);
      setDeleteOpen(false);
      if (res.documentDeleted) {
        goHome();
        return;
      }
      const nextPages = pages.filter((p) => p.id !== activePage.id);
      setPages(nextPages);
      setActiveIndex((idx) => Math.min(idx, Math.max(0, nextPages.length - 1)));
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal menghapus halaman dokumen.',
      );
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc) return;
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    try {
      const updated = await renameDocument(doc.id, trimmed);
      if (updated) setDoc(updated);
      setRenameOpen(false);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal mengubah nama dokumen.',
      );
    }
  };

  const handleSaveOrder = async (orderedIds: string[]) => {
    if (!doc) return;
    try {
      const updatedDoc = await reorderPages(doc.id, orderedIds);
      if (updatedDoc) setDoc(updatedDoc);
      const byId = new Map(pages.map((p) => [p.id, p]));
      const reordered = orderedIds
        .map((id) => byId.get(id))
        .filter((p): p is PageRecord => Boolean(p));
      setPages(reordered);
      if (activePage) {
        const nextIdx = reordered.findIndex((p) => p.id === activePage.id);
        if (nextIdx >= 0) setActiveIndex(nextIdx);
      }
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal menyimpan urutan halaman.',
      );
      throw err;
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-6 text-sm text-[var(--muted)]">
        <div role="status" aria-live="polite">Membuka dokumen...</div>
      </div>
    );
  }

  if (loadError || !doc || !activePage) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-[var(--bg)] p-6 text-center">
        <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
          {loadError ?? 'Dokumen tidak ditemukan.'}
        </p>
        <button
          type="button"
          onClick={goHome}
          className="min-h-[44px] rounded-lg bg-[var(--accent)] px-5 text-sm font-semibold text-white"
        >
          Kembali ke Beranda
        </button>
      </div>
    );
  }

  const isBusy = processingPage || Boolean(applyAllProgress);

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--bg)] text-[var(--ink)]">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--divider)] bg-[var(--surface)] px-3 py-2.5 safe-pt">
        <button
          type="button"
          onClick={goHome}
          aria-label="Kembali ke daftar dokumen"
          className="motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-lg px-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
        >
          <BackArrowIcon className="w-5 h-5" />
          <span className="hidden sm:inline">Daftar</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setRenameValue(doc.title);
            setRenameOpen(true);
          }}
          aria-label={`Ubah judul dokumen ${doc.title}`}
          className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-center hover:bg-[var(--surface-subtle)]"
        >
          <span className="truncate text-sm font-bold text-[var(--ink)]">
            {doc.title}
          </span>
          <EditPencilIcon className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" />
        </button>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setExportOpen(true)}
            className="motion-transition inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-sm font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <ShareDocIcon className="w-4 h-4" />
            <span>Ekspor</span>
          </button>
        </div>
      </header>

      <main className="relative flex min-h-0 flex-1 flex-col">
        {/* Main Zoomable & Swipeable Preview Stage */}
        <div className="relative min-h-0 flex-1 bg-[var(--surface-subtle)]">
          <div
            className="absolute inset-0 overflow-auto"
            onTouchStart={(e) => {
              if (zoomLevel === 1 && e.touches.length === 1) {
                touchStartXRef.current = e.touches[0].clientX;
              }
            }}
            onTouchEnd={(e) => {
              if (zoomLevel !== 1 || touchStartXRef.current === null) return;
              const dx = e.changedTouches[0].clientX - touchStartXRef.current;
              touchStartXRef.current = null;
              if (Math.abs(dx) > 48) {
                if (dx < 0 && activeIndex < pages.length - 1) {
                  setActiveIndex((i) => i + 1);
                } else if (dx > 0 && activeIndex > 0) {
                  setActiveIndex((i) => i - 1);
                }
              }
            }}
          >
            <div className="flex min-h-full min-w-full p-4">
              {previewUrl ? (
                <button
                  type="button"
                  onClick={() =>
                    setZoomLevel((z) => (z === 1 ? 1.75 : z === 1.75 ? 2.5 : 1))
                  }
                  aria-label={`Pratinjau halaman ${activeIndex + 1} dari ${pages.length}. Ketuk untuk perbesar (${zoomLevel}x).`}
                  className={
                    zoomLevel === 1
                      ? 'm-auto flex max-w-full items-center justify-center rounded bg-transparent p-0'
                      : 'm-auto flex shrink-0 items-center justify-center rounded bg-transparent p-0'
                  }
                >
                  <img
                    src={previewUrl}
                    alt={`Halaman ${activeIndex + 1} dari ${doc.title}`}
                    width={activePage.width}
                    height={activePage.height}
                    style={
                      zoomLevel === 1
                        ? undefined
                        : { height: `${Math.round(52 * zoomLevel)}dvh` }
                    }
                    className={
                      zoomLevel === 1
                        ? 'motion-transition block max-h-[52dvh] max-w-full h-auto w-auto rounded border border-[var(--divider)] bg-white object-contain shadow-md'
                        : 'motion-transition block max-w-none w-auto rounded border border-[var(--divider)] bg-white object-contain shadow-md'
                    }
                  />
                </button>
              ) : null}
            </div>
          </div>

          {processingPage ? (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-[var(--divider)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)] shadow"
            >
              Memproses halaman...
            </div>
          ) : null}

          <div className="pointer-events-none absolute left-3 right-3 top-3 flex items-center justify-between">
            <span className="font-mono-meta rounded-md border border-[var(--divider)] bg-[var(--surface)]/95 px-2.5 py-1 text-xs font-semibold text-[var(--ink)] shadow-xs">
              {String(activeIndex + 1).padStart(2, '0')} /{' '}
              {String(pages.length).padStart(2, '0')}
            </span>

            <span className="font-mono-meta rounded-md border border-[var(--divider)] bg-[var(--surface)]/95 px-2 py-1 text-xs text-[var(--muted)]">
              Zoom {zoomLevel}x
            </span>
          </div>

          {pages.length > 1 ? (
            <>
              <button
                type="button"
                aria-label="Halaman sebelumnya"
                disabled={activeIndex === 0}
                onClick={() => {
                  setZoomLevel(1);
                  setActiveIndex((i) => Math.max(0, i - 1));
                }}
                className="absolute left-2 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/90 text-[var(--ink)] shadow hover:bg-[var(--surface)] disabled:opacity-30"
              >
                <BackArrowIcon className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Halaman berikutnya"
                disabled={activeIndex >= pages.length - 1}
                onClick={() => {
                  setZoomLevel(1);
                  setActiveIndex((i) => Math.min(pages.length - 1, i + 1));
                }}
                className="absolute right-2 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/90 text-[var(--ink)] shadow hover:bg-[var(--surface)] disabled:opacity-30"
              >
                <ForwardArrowIcon className="w-5 h-5" />
              </button>
            </>
          ) : null}
        </div>

        {/* Thumbnail Strip (shown when multi-page or quick page indicator) */}
        {pages.length > 1 ? (
          <div className="flex items-center gap-2 overflow-x-auto border-t border-[var(--divider)] bg-[var(--bg)] px-3 py-2">
            {pages.map((p, idx) => (
              <StripThumb
                key={p.id}
                page={p}
                index={idx}
                active={idx === activeIndex}
                onSelect={() => {
                  setZoomLevel(1);
                  setActiveIndex(idx);
                }}
              />
            ))}
          </div>
        ) : null}

        {/* Filter Bar + Page Tools */}
        <section
          aria-label="Filter dan alat halaman"
          className="border-t border-[var(--divider)] bg-[var(--surface)] px-3 pb-3 pt-2.5 safe-pb"
        >
          <div className="mx-auto max-w-3xl space-y-2.5">
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {FILTER_OPTIONS.map((opt) => {
                const selected = activePage.filterType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={processingPage || Boolean(applyAllProgress)}
                    onClick={() => void handleSelectFilter(opt.id)}
                    className={`motion-transition inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--surface-subtle)] text-[var(--accent-text)]'
                        : 'border-[var(--divider)] bg-[var(--bg)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    {selected ? (
                      <CheckIcon className="w-3.5 h-3.5" />
                    ) : opt.id === 'magic' ? (
                      <FlatbedSheetIcon className="w-3.5 h-3.5" />
                    ) : null}
                    <span>{opt.label}</span>
                  </button>
                );
              })}

              {pages.length > 1 ? (
                <button
                  type="button"
                  disabled={processingPage || Boolean(applyAllProgress)}
                  onClick={() => void handleApplyFilterToAll()}
                  className="motion-transition ml-auto inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  {applyAllProgress
                    ? `Menerapkan ${applyAllProgress.current}/${applyAllProgress.total}`
                    : 'Terapkan ke Semua'}
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-5 gap-1.5 border-t border-[var(--divider)] pt-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleOpenCrop()}
                className="motion-transition flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
              >
                <CropCornersIcon className="w-4 h-4" />
                <span>Crop</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRotate()}
                className="motion-transition flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
              >
                <RotateCwIcon className="w-4 h-4" />
                <span>Putar</span>
              </button>

              <button
                type="button"
                disabled={pages.length < 2 || isBusy}
                onClick={() => setReorderOpen(true)}
                className="motion-transition flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
              >
                <ReorderGridIcon className="w-4 h-4" />
                <span>Urutkan</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => setAddPageOpen(true)}
                className="motion-transition flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
              >
                <PlusIcon className="w-4 h-4" />
                <span>Tambah</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => setDeleteOpen(true)}
                className="motion-transition flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)] disabled:opacity-40"
              >
                <TrashIcon className="w-4 h-4" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          setAddPageOpen(false);
          const inputEl = e.currentTarget;
          const picked = e.target.files ? Array.from(e.target.files) : [];
          if (picked.length > 0) {
            void handleImportedFiles(picked, doc.id).finally(() => {
              inputEl.value = '';
            });
          } else {
            inputEl.value = '';
          }
        }}
      />

      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          setAddPageOpen(false);
          const inputEl = e.currentTarget;
          const picked = e.target.files ? Array.from(e.target.files) : [];
          if (picked.length > 0) {
            void handleImportedFiles(picked, doc.id).finally(() => {
              inputEl.value = '';
            });
          } else {
            inputEl.value = '';
          }
        }}
      />

      <Modal open={renameOpen} onClose={() => setRenameOpen(false)} title="Ubah nama dokumen">
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="editor-rename-input"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              Judul dokumen
            </label>
            <input
              id="editor-rename-input"
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="min-h-[46px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              className="min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!renameValue.trim()}
              className="min-h-[44px] rounded-lg bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={addPageOpen} onClose={() => setAddPageOpen(false)} title="Tambah halaman">
        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => {
              setAddPageOpen(false);
              setScreen({ name: 'camera', appendToDocId: doc.id });
            }}
            className="inline-flex min-h-[48px] items-center gap-3 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-white hover:bg-[var(--accent-hover)]"
          >
            <ScanFrameIcon className="w-5 h-5" />
            <span>Scan pakai kamera web</span>
          </button>
          <button
            type="button"
            onClick={() => nativeCameraInputRef.current?.click()}
            className="inline-flex min-h-[48px] items-center gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <CameraLensIcon className="w-5 h-5" />
            <span>Foto pakai kamera HP</span>
          </button>
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="inline-flex min-h-[48px] items-center gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <GalleryImportIcon className="w-5 h-5" />
            <span>Ambil foto dari galeri</span>
          </button>
        </div>
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={pages.length === 1 ? 'Hapus halaman dan dokumen?' : 'Hapus halaman ini?'}
      >
        <p className="text-sm text-[var(--muted)]">
          {pages.length === 1
            ? `Ini satu-satunya halaman di ${doc.title}. Kalau dihapus, dokumennya ikut terhapus dari daftar.`
            : `Halaman ${activeIndex + 1} akan dihapus dari dokumen ini.`}
        </p>
        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setDeleteOpen(false)}
            className="min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)]"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => void handleDeleteCurrentPage()}
            className="min-h-[44px] rounded-lg bg-[var(--danger)] px-5 text-sm font-semibold text-white"
          >
            {pages.length === 1 ? 'Hapus Dokumen' : 'Hapus Halaman'}
          </button>
        </div>
      </Modal>

      <ReorderModal
        open={reorderOpen}
        onClose={() => setReorderOpen(false)}
        pages={pages}
        onSaveOrder={handleSaveOrder}
      />

      <ExportSheet
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title={doc.title}
        pages={pages}
      />
    </div>
  );
};
