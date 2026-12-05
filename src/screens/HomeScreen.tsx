import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteDocument,
  deleteDocuments,
  getDocumentsWithPages,
  getDocumentWithPages,
  listDocumentSummaries,
  renameDocument,
} from '../db/repository';
import { handleImportedFiles } from '../services/capturePipeline';
import type { ExportDocumentInput } from '../services/pdfExport';
import { useAppStore } from '../store/useAppStore';
import type { DocumentSummary } from '../types/scanner';
import { useObjectUrl } from '../utils/objectUrl';
import { ExportSheet } from '../components/ExportSheet';
import {
  CameraLensIcon,
  CheckIcon,
  CloseIcon,
  EditPencilIcon,
  GalleryImportIcon,
  KertasLogoMark,
  MoreDotsIcon,
  ScanFrameIcon,
  SearchIcon,
  ShareDocIcon,
  TrashIcon,
} from '../components/Icons';
import { Modal } from '../components/Modal';
import { ThemeToggle } from '../components/ThemeToggle';

const STORAGE_NOTE_DISMISSED_KEY = 'kertas-storage-note-dismissed';

function formatTimestamp(epochMs: number): string {
  const d = new Date(epochMs);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

interface DocumentCardProps {
  doc: DocumentSummary;
  selectionMode: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
  onExport: () => void;
  onRename: () => void;
  onDelete: () => void;
}

const DocumentCard: React.FC<DocumentCardProps> = ({
  doc,
  selectionMode,
  selected,
  onToggleSelect,
  onOpen,
  onExport,
  onRename,
  onDelete,
}) => {
  const thumbUrl = useObjectUrl(doc.coverThumbBlob);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (selectionMode && menuOpen) {
      setMenuOpen(false);
    }
  }, [selectionMode, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  return (
    <article
      className={`relative flex items-stretch gap-3 rounded-xl border p-3 shadow-xs ${
        selectionMode && selected
          ? 'border-[var(--accent)] bg-[var(--surface-subtle)]'
          : 'border-[var(--divider)] bg-[var(--surface)]'
      }`}
    >
      <button
        type="button"
        onClick={selectionMode ? onToggleSelect : onOpen}
        aria-pressed={selectionMode ? selected : undefined}
        aria-label={
          selectionMode
            ? `${selected ? 'Batalkan pilihan' : 'Pilih'} dokumen ${doc.title}, ${doc.pageCount} halaman`
            : `Buka dokumen ${doc.title}, ${doc.pageCount} halaman`
        }
        className="motion-transition flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:bg-[var(--bg)]/60 active:scale-[0.99]"
      >
        {selectionMode ? (
          <span
            aria-hidden="true"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${
              selected
                ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                : 'border-[var(--border-strong)] bg-[var(--surface)] text-transparent'
            }`}
          >
            <CheckIcon className="w-3.5 h-3.5" />
          </span>
        ) : null}

        <div className="relative h-20 w-16 shrink-0 overflow-hidden rounded-md border border-[var(--divider)] bg-white">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={`Sampul ${doc.title}`}
              width={64}
              height={80}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[var(--surface-subtle)] text-[var(--muted)]">
              <ScanFrameIcon className="w-5 h-5" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 py-0.5">
          <h2 className="truncate text-base font-semibold text-[var(--ink)]">
            {doc.title}
          </h2>
          <div className="font-mono-meta mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[var(--muted)]">
            <span>{doc.pageCount} hal</span>
            <span aria-hidden="true">/</span>
            <span>{formatTimestamp(doc.updatedAt)}</span>
          </div>
        </div>
      </button>

      {!selectionMode ? (
        <div ref={menuRef} className="relative flex items-center">
          <button
            ref={menuButtonRef}
            type="button"
            aria-label={`Opsi untuk ${doc.title}`}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-transparent text-[var(--muted)] hover:border-[var(--divider)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
          >
            <MoreDotsIcon className="w-5 h-5" />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 top-12 z-20 w-48 rounded-xl border border-[var(--divider)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-elev)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onExport();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
              >
                <ShareDocIcon className="w-4 h-4" />
                <span>Ekspor / Bagikan PDF</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onRename();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
              >
                <EditPencilIcon className="w-4 h-4" />
                <span>Ubah Nama</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]"
              >
                <TrashIcon className="w-4 h-4" />
                <span>Hapus Dokumen</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
};

export const HomeScreen: React.FC = () => {
  const setScreen = useAppStore((s) => s.setScreen);
  const opencvStatus = useAppStore((s) => s.opencvStatus);
  const opencvError = useAppStore((s) => s.opencvError);
  const globalError = useAppStore((s) => s.globalError);
  const setGlobalError = useAppStore((s) => s.setGlobalError);

  const [query, setQuery] = useState('');
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [noteDismissed, setNoteDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_NOTE_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [loadingBulkExport, setLoadingBulkExport] = useState(false);

  const [renameTarget, setRenameTarget] = useState<DocumentSummary | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DocumentSummary | null>(null);
  const [exportDocsTarget, setExportDocsTarget] = useState<ExportDocumentInput[] | null>(null);

  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const fetchDocs = useCallback(async (searchText: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await listDocumentSummaries(searchText);
      setDocs(list);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Gagal membaca daftar dokumen dari penyimpanan lokal browser.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchDocs(query);
  }, [query, fetchDocs]);

  useEffect(() => {
    if (!selectionMode) return;
    if (docs.length === 0) {
      setSelectionMode(false);
      setSelectedIds(new Set());
      return;
    }
    const available = new Set(docs.map((d) => d.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (available.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [docs, selectionMode]);

  useEffect(() => {
    if (!selectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !bulkDeleteOpen &&
        exportDocsTarget === null &&
        renameTarget === null &&
        deleteTarget === null
      ) {
        setSelectionMode(false);
        setSelectedIds(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectionMode, bulkDeleteOpen, exportDocsTarget, renameTarget, deleteTarget]);

  const dismissNote = () => {
    setNoteDismissed(true);
    try {
      window.localStorage.setItem(STORAGE_NOTE_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage error
    }
  };

  const toggleSelectDoc = (docId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) {
        next.delete(docId);
      } else {
        next.add(docId);
      }
      return next;
    });
  };

  const allSelected = docs.length > 0 && docs.every((d) => selectedIds.has(d.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(docs.map((d) => d.id)));
    }
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const openQuickExport = async (doc: DocumentSummary) => {
    try {
      const full = await getDocumentWithPages(doc.id);
      if (!full || full.pages.length === 0) {
        setGlobalError('Dokumen tidak memiliki halaman untuk diekspor.');
        return;
      }
      setExportDocsTarget([{ title: full.document.title, pages: full.pages }]);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal membuka dokumen untuk ekspor PDF.',
      );
    }
  };

  const openBulkExport = async () => {
    const orderedIds = docs.filter((d) => selectedIds.has(d.id)).map((d) => d.id);
    if (orderedIds.length === 0) return;
    setLoadingBulkExport(true);
    try {
      const loaded = await getDocumentsWithPages(orderedIds);
      if (loaded.length === 0) {
        setGlobalError('Dokumen terpilih tidak memiliki halaman untuk diekspor.');
        return;
      }
      setExportDocsTarget(
        loaded.map((entry) => ({ title: entry.document.title, pages: entry.pages })),
      );
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal menyiapkan dokumen terpilih.',
      );
    } finally {
      setLoadingBulkExport(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameInput.trim();
    if (!trimmed) return;
    try {
      await renameDocument(renameTarget.id, trimmed);
      setRenameTarget(null);
      await fetchDocs(query);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal mengubah nama dokumen.',
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDocument(deleteTarget.id);
      setDeleteTarget(null);
      await fetchDocs(query);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal menghapus dokumen.',
      );
    }
  };

  const handleConfirmBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    try {
      await deleteDocuments(ids);
      setBulkDeleteOpen(false);
      exitSelectionMode();
      await fetchDocs(query);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Gagal menghapus dokumen terpilih.',
      );
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-10 border-b border-[var(--divider)] bg-[var(--bg)]/95 backdrop-blur-sm safe-pt">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <KertasLogoMark className="w-8 h-8 shrink-0" />
            <div>
              <h1 className="text-lg font-bold leading-tight tracking-tight text-[var(--ink)]">
                Kertas
              </h1>
              <p className="text-xs text-[var(--muted)]">
                {opencvStatus === 'loading'
                  ? 'Menyiapkan scanner...'
                  : opencvStatus === 'error'
                    ? 'Scanner gagal dimuat'
                    : 'Scanner PDF'}
              </p>
            </div>
          </div>

          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-32 pt-4">
        {globalError ? (
          <div
            role="alert"
            className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-[var(--danger)] bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)]"
          >
            <p className="font-medium">{globalError}</p>
            <button
              type="button"
              aria-label="Tutup pesan kesalahan"
              onClick={() => setGlobalError(null)}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg hover:bg-black/10"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        {opencvStatus === 'error' && opencvError ? (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-[var(--danger)] bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)]"
          >
            <strong>Scanner gagal dimuat:</strong> {opencvError}. Muat ulang halaman untuk coba lagi.
          </div>
        ) : null}

        <div className="mb-4">
          <label htmlFor="search-documents" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
            Cari dokumen
          </label>
          <div className="relative flex items-center">
            <SearchIcon className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--muted)]" />
            <input
              id="search-documents"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari judul dokumen..."
              className="min-h-[46px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] pl-10 pr-12 text-sm text-[var(--ink)] placeholder:text-[var(--muted)]"
            />
            {query ? (
              <button
                type="button"
                aria-label="Bersihkan pencarian"
                onClick={() => setQuery('')}
                className="absolute right-1 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--ink)]"
              >
                <CloseIcon className="w-4 h-4" />
              </button>
            ) : null}
          </div>
        </div>

        {!noteDismissed ? (
          <div className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3.5 text-xs leading-relaxed text-[var(--muted)]">
            <p>
              Semua scan diproses dan disimpan di browser perangkat ini, tidak dikirim ke server. Kalau mau disimpan jangka panjang, ekspor PDF ke Files atau Google Drive.
            </p>
            <button
              type="button"
              aria-label="Tutup pengingat penyimpanan lokal"
              onClick={dismissNote}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-[var(--divider)] bg-[var(--surface)] p-8 text-center"
          >
            <p className="text-sm font-medium text-[var(--muted)]">
              Memuat daftar dokumen...
            </p>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--danger)] bg-[var(--danger-bg)] p-6 text-center"
          >
            <p className="text-sm font-semibold text-[var(--danger)]">{loadError}</p>
            <button
              type="button"
              onClick={() => void fetchDocs(query)}
              className="mt-3 min-h-[44px] rounded-lg border border-[var(--danger)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)]"
            >
              Muat Ulang Daftar
            </button>
          </div>
        ) : docs.length === 0 ? (
          <section className="mx-auto mt-4 max-w-md rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)] p-7 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-xl bg-[var(--surface-subtle)]">
              <KertasLogoMark className="w-10 h-10" />
            </div>
            {query.trim() ? (
              <>
                <h2 className="text-base font-bold text-[var(--ink)]">
                  Dokumen tidak ditemukan
                </h2>
                <p className="mt-1.5 text-sm text-[var(--muted)]">
                  Tidak ada judul yang cocok dengan "{query}". Coba kata kunci lain atau hapus pencarian.
                </p>
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="mt-4 min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                >
                  Tampilkan Semua Dokumen
                </button>
              </>
            ) : (
              <>
                <h2 className="text-base font-bold text-[var(--ink)]">
                  Belum ada dokumen tersimpan
                </h2>
                <p className="mt-1.5 text-sm text-[var(--muted)]">
                  Foto dokumen kertas lewat kamera atau ambil dari galeri, lalu simpan sebagai PDF bersih dengan Magic Scan.
                </p>
                <button
                  type="button"
                  onClick={() => setScreen({ name: 'camera' })}
                  className="motion-transition mt-5 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  <ScanFrameIcon className="w-5 h-5" />
                  <span>Pindai Dokumen Pertama</span>
                </button>
              </>
            )}
          </section>
        ) : (
          <section aria-label="Daftar dokumen tersimpan">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-meta text-xs font-medium text-[var(--muted)]">
                {selectionMode ? `${selectedIds.size} dipilih` : `${docs.length} dokumen`}
              </span>

              {selectionMode ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="motion-transition min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    {allSelected ? 'Kosongkan' : 'Pilih semua'}
                  </button>
                  <button
                    type="button"
                    onClick={exitSelectionMode}
                    className="motion-transition min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode(true);
                    setSelectedIds(new Set());
                  }}
                  className="motion-transition min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                >
                  Pilih
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {docs.map((doc) => (
                <DocumentCard
                  key={doc.id}
                  doc={doc}
                  selectionMode={selectionMode}
                  selected={selectedIds.has(doc.id)}
                  onToggleSelect={() => toggleSelectDoc(doc.id)}
                  onOpen={() => setScreen({ name: 'editor', documentId: doc.id })}
                  onExport={() => void openQuickExport(doc)}
                  onRename={() => {
                    setRenameTarget(doc);
                    setRenameInput(doc.title);
                  }}
                  onDelete={() => setDeleteTarget(doc)}
                />
              ))}
            </div>
          </section>
        )}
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
          const inputEl = e.currentTarget;
          const picked = e.target.files ? Array.from(e.target.files) : [];
          if (picked.length > 0) {
            void handleImportedFiles(picked).finally(() => {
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
          const inputEl = e.currentTarget;
          const picked = e.target.files ? Array.from(e.target.files) : [];
          if (picked.length > 0) {
            void handleImportedFiles(picked).finally(() => {
              inputEl.value = '';
            });
          } else {
            inputEl.value = '';
          }
        }}
      />

      <nav
        aria-label={selectionMode ? 'Aksi dokumen terpilih' : 'Aksi pindai utama'}
        className="fixed bottom-0 left-0 right-0 z-20 border-t border-[var(--divider)] bg-[var(--surface)]/95 backdrop-blur-sm safe-pb"
      >
        {selectionMode ? (
          <div className="mx-auto flex w-full max-w-5xl items-center gap-2.5 px-4 pt-3">
            <button
              type="button"
              disabled={selectedIds.size === 0 || loadingBulkExport}
              onClick={() => setBulkDeleteOpen(true)}
              className="motion-transition inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--danger)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)] disabled:opacity-40"
            >
              <TrashIcon className="w-4 h-4" />
              <span>Hapus ({selectedIds.size})</span>
            </button>

            <button
              type="button"
              disabled={selectedIds.size === 0 || loadingBulkExport}
              onClick={() => void openBulkExport()}
              className="motion-transition inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-white shadow-sm hover:bg-[var(--accent-hover)] disabled:opacity-40"
            >
              <ShareDocIcon className="w-5 h-5" />
              <span>
                {loadingBulkExport
                  ? 'Menyiapkan...'
                  : `Bagikan / Simpan PDF (${selectedIds.size})`}
              </span>
            </button>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-5xl items-center gap-2.5 px-4 pt-3">
            <button
              type="button"
              onClick={() => nativeCameraInputRef.current?.click()}
              aria-label="Buka kamera bawaan HP"
              className="motion-transition inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] active:scale-[0.98]"
            >
              <CameraLensIcon className="w-5 h-5" />
              <span className="hidden sm:inline">Kamera HP</span>
            </button>

            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              aria-label="Impor foto dari galeri"
              className="motion-transition inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] active:scale-[0.98]"
            >
              <GalleryImportIcon className="w-5 h-5" />
              <span className="hidden sm:inline">Galeri</span>
            </button>

            <button
              type="button"
              onClick={() => setScreen({ name: 'camera' })}
              className="motion-transition inline-flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-xl bg-[var(--accent)] px-5 text-sm font-bold text-white shadow-sm hover:bg-[var(--accent-hover)] active:scale-[0.99]"
            >
              <ScanFrameIcon className="w-5 h-5" />
              <span>Pindai Dokumen</span>
            </button>
          </div>
        )}
      </nav>

      <Modal
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title="Ubah nama dokumen"
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="rename-doc-input"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              Judul dokumen
            </label>
            <input
              id="rename-doc-input"
              type="text"
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="min-h-[46px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!renameInput.trim()}
              className="min-h-[44px] rounded-lg bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Hapus dokumen?"
      >
        <p className="text-sm text-[var(--muted)]">
          Dokumen <strong className="text-[var(--ink)]">{deleteTarget?.title}</strong> ({deleteTarget?.pageCount} halaman) akan dihapus dari browser ini dan tidak bisa dikembalikan.
        </p>
        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setDeleteTarget(null)}
            className="min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)]"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDelete()}
            className="min-h-[44px] rounded-lg bg-[var(--danger)] px-5 text-sm font-semibold text-white"
          >
            Hapus Permanen
          </button>
        </div>
      </Modal>

      <Modal
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        title={`Hapus ${selectedIds.size} dokumen?`}
      >
        <p className="text-sm text-[var(--muted)]">
          {selectedIds.size} dokumen terpilih akan dihapus dari browser ini dan tidak bisa dikembalikan.
        </p>
        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setBulkDeleteOpen(false)}
            className="min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)]"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmBulkDelete()}
            className="min-h-[44px] rounded-lg bg-[var(--danger)] px-5 text-sm font-semibold text-white"
          >
            Hapus Semua ({selectedIds.size})
          </button>
        </div>
      </Modal>

      <ExportSheet
        open={exportDocsTarget !== null}
        onClose={() => setExportDocsTarget(null)}
        documents={exportDocsTarget ?? []}
      />
    </div>
  );
};
