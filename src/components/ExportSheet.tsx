import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ExportPreset, PageRecord } from '../types/scanner';
import {
  buildMergedPdfFile,
  buildMultiplePdfFiles,
  buildPdfFile,
  type BuiltPdfFile,
  canUseNativeFileShare,
  downloadPdfFiles,
  EXPORT_PRESET_CONFIG,
  type ExportDocumentInput,
  sharePdfFilesNow,
} from '../services/pdfExport';
import { sanitizePdfFilename } from '../utils/filename';
import { DownloadDocIcon, ShareDocIcon } from './Icons';
import { Modal } from './Modal';

interface ExportSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  pages?: PageRecord[];
  documents?: ExportDocumentInput[];
}

const PRESET_ORDER: ExportPreset[] = ['compact', 'balanced', 'high'];

export const ExportSheet: React.FC<ExportSheetProps> = ({
  open,
  onClose,
  title = '',
  pages = [],
  documents,
}) => {
  const exportDocs = useMemo<ExportDocumentInput[]>(() => {
    if (documents && documents.length > 0) {
      return documents;
    }
    if (pages.length > 0) {
      return [{ title, pages }];
    }
    return [];
  }, [documents, pages, title]);

  const isMultiDoc = exportDocs.length > 1;
  const totalPages = useMemo(
    () => exportDocs.reduce((sum, doc) => sum + doc.pages.length, 0),
    [exportDocs],
  );
  const defaultMergedName = `Gabungan_${Math.max(2, exportDocs.length)}_Dokumen`;

  const [preset, setPreset] = useState<ExportPreset>('balanced');
  const [outputMode, setOutputMode] = useState<'separate' | 'merged'>('separate');
  const [mergedTitle, setMergedTitle] = useState(defaultMergedName);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [readyToShare, setReadyToShare] = useState<BuiltPdfFile[] | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const exportRunIdRef = useRef(0);

  const singleShareSupported = canUseNativeFileShare(1);
  const multiShareSupported = canUseNativeFileShare(
    outputMode === 'separate' && isMultiDoc ? exportDocs.length : 1,
  );
  const shareSupported =
    outputMode === 'separate' && isMultiDoc ? multiShareSupported : singleShareSupported;

  const displayTitle = isMultiDoc
    ? outputMode === 'merged'
      ? mergedTitle.trim() || defaultMergedName
      : `${exportDocs.length} dokumen terpilih`
    : exportDocs[0]?.title || title;

  const targetFilename =
    isMultiDoc && outputMode === 'separate'
      ? `${exportDocs.length} file PDF terpisah`
      : sanitizePdfFilename(displayTitle);

  useEffect(() => {
    if (open) {
      setWorking(false);
      setProgress(null);
      setReadyToShare(null);
      setStatusMessage(null);
      setErrorMessage(null);
      setOutputMode('separate');
      setMergedTitle(defaultMergedName);
    } else {
      exportRunIdRef.current += 1;
    }
    return () => {
      exportRunIdRef.current += 1;
    };
  }, [open, defaultMergedName]);

  useEffect(() => {
    setReadyToShare(null);
    setStatusMessage(null);
    setErrorMessage(null);
  }, [preset, outputMode, mergedTitle, exportDocs]);

  const buildSelectedPdfs = async (runId: number): Promise<BuiltPdfFile[]> => {
    const onProgress = (current: number, total: number) => {
      if (exportRunIdRef.current === runId) {
        setProgress({ current, total });
      }
    };

    if (!isMultiDoc) {
      const only = exportDocs[0];
      const built = await buildPdfFile(only.pages, only.title, preset, onProgress);
      return [built];
    }

    if (outputMode === 'merged') {
      const merged = await buildMergedPdfFile(
        exportDocs,
        mergedTitle.trim() || defaultMergedName,
        preset,
        onProgress,
      );
      return [merged];
    }

    return buildMultiplePdfFiles(exportDocs, preset, onProgress);
  };

  const handleShareTapNow = async () => {
    if (!readyToShare || readyToShare.length === 0) return;
    const shareTitle =
      isMultiDoc && outputMode === 'separate'
        ? `${readyToShare.length} Dokumen PDF`
        : readyToShare[0].title;
    const outcome = await sharePdfFilesNow(readyToShare, shareTitle);
    const totalBytes = readyToShare.reduce((sum, f) => sum + f.bytes.byteLength, 0);
    const sizeKb = Math.max(1, Math.round(totalBytes / 1024));

    if (outcome === 'shared') {
      setReadyToShare(null);
      setStatusMessage(
        readyToShare.length > 1
          ? `${readyToShare.length} file PDF (${sizeKb} KB) siap dibagikan.`
          : `PDF (${sizeKb} KB) siap dibagikan.`,
      );
      setErrorMessage(null);
    } else if (outcome === 'cancelled') {
      setStatusMessage('Berbagi dibatalkan.');
    } else if (outcome === 'gesture-expired') {
      setErrorMessage('Ketuk sekali lagi tombol Kirim ke Share di atas untuk membuka menu bagikan.');
    } else {
      await downloadPdfFiles(readyToShare);
      setReadyToShare(null);
      setStatusMessage(
        readyToShare.length > 1
          ? `Browser belum mendukung bagikan banyak file langsung, ${readyToShare.length} file PDF (${sizeKb} KB) diunduh ke perangkat.`
          : `Share langsung tidak tersedia, ${readyToShare[0].filename} (${sizeKb} KB) diunduh ke perangkat.`,
      );
    }
  };

  const handleRunExport = async (mode: 'share' | 'download') => {
    if (exportDocs.length === 0 || totalPages === 0) return;
    const runId = ++exportRunIdRef.current;
    setWorking(true);
    setReadyToShare(null);
    setErrorMessage(null);
    setStatusMessage(null);
    setProgress({ current: 1, total: totalPages });

    try {
      const built = await buildSelectedPdfs(runId);
      if (exportRunIdRef.current !== runId) return;

      const totalBytes = built.reduce((sum, f) => sum + f.bytes.byteLength, 0);
      const sizeKb = Math.max(1, Math.round(totalBytes / 1024));

      if (mode === 'share') {
        const shareTitle =
          built.length > 1 ? `${built.length} Dokumen PDF` : built[0].title;
        const outcome = await sharePdfFilesNow(built, shareTitle);
        if (exportRunIdRef.current !== runId) return;

        if (outcome === 'shared') {
          setStatusMessage(
            built.length > 1
              ? `${built.length} file PDF (${sizeKb} KB) siap dibagikan.`
              : `PDF (${sizeKb} KB) siap dibagikan.`,
          );
          return;
        }
        if (outcome === 'cancelled') {
          setStatusMessage('Berbagi dibatalkan.');
          return;
        }
        if (outcome === 'gesture-expired') {
          setReadyToShare(built);
          setStatusMessage(
            `${built.length > 1 ? `${built.length} file PDF` : built[0].filename} (${sizeKb} KB) sudah siap. Ketuk tombol Buka Menu Share di bawah.`,
          );
          return;
        }
      }

      await downloadPdfFiles(built);
      if (exportRunIdRef.current !== runId) return;
      setStatusMessage(
        built.length > 1
          ? `${built.length} file PDF (${sizeKb} KB) tersimpan.`
          : `${built[0].filename} (${sizeKb} KB) tersimpan.`,
      );
    } catch (err) {
      if (exportRunIdRef.current === runId) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Gagal membuat file PDF. Coba lagi.',
        );
      }
    } finally {
      if (exportRunIdRef.current === runId) {
        setWorking(false);
        setProgress(null);
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!working) onClose();
      }}
      title="Ekspor PDF"
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-[var(--divider)] bg-[var(--bg)] p-3">
          <div className="text-xs font-medium text-[var(--muted)]">
            {isMultiDoc ? 'Ringkasan pilihan' : 'Nama file'}
          </div>
          <div className="font-mono-meta mt-0.5 truncate text-sm font-semibold text-[var(--ink)]">
            {targetFilename}
          </div>
          <div className="font-mono-meta mt-1 text-xs text-[var(--muted)]">
            {isMultiDoc
              ? `${exportDocs.length} dokumen, ${totalPages} halaman total, format A4`
              : `${totalPages} halaman, format A4 otomatis`}
          </div>
        </div>

        {isMultiDoc ? (
          <div className="space-y-2.5">
            <div className="text-sm font-semibold text-[var(--ink)]">Format ekspor banyak</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={working}
                aria-pressed={outputMode === 'separate'}
                onClick={() => setOutputMode('separate')}
                className={`motion-transition min-h-[44px] rounded-lg border px-3 text-xs font-semibold ${
                  outputMode === 'separate'
                    ? 'border-[var(--accent)] bg-[var(--surface-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--divider)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--bg)]'
                }`}
              >
                File terpisah ({exportDocs.length} PDF)
              </button>
              <button
                type="button"
                disabled={working}
                aria-pressed={outputMode === 'merged'}
                onClick={() => setOutputMode('merged')}
                className={`motion-transition min-h-[44px] rounded-lg border px-3 text-xs font-semibold ${
                  outputMode === 'merged'
                    ? 'border-[var(--accent)] bg-[var(--surface-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--divider)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--bg)]'
                }`}
              >
                Gabung 1 PDF
              </button>
            </div>

            {outputMode === 'merged' ? (
              <div>
                <label
                  htmlFor="merged-pdf-title"
                  className="mb-1 block text-xs font-medium text-[var(--muted)]"
                >
                  Nama file gabungan
                </label>
                <input
                  id="merged-pdf-title"
                  type="text"
                  disabled={working}
                  value={mergedTitle}
                  onChange={(e) => setMergedTitle(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                />
              </div>
            ) : !multiShareSupported && singleShareSupported ? (
              <p className="text-xs text-[var(--muted)]">
                Untuk kirim sekaligus sebagai 1 dokumen lewat WhatsApp, pilih Gabung 1 PDF.
              </p>
            ) : null}
          </div>
        ) : null}

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-[var(--ink)]">
            Kualitas dan ukuran file
          </legend>
          {PRESET_ORDER.map((key) => {
            const cfg = EXPORT_PRESET_CONFIG[key];
            const selected = preset === key;
            return (
              <label
                key={key}
                className={`flex min-h-[48px] items-start gap-3 rounded-lg border p-3 ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--surface-subtle)]'
                    : 'border-[var(--divider)] bg-[var(--surface)] hover:bg-[var(--bg)]'
                }`}
              >
                <input
                  type="radio"
                  name="export-preset"
                  value={key}
                  checked={selected}
                  disabled={working}
                  onChange={() => setPreset(key)}
                  className="mt-1 h-4 w-4 accent-[var(--accent)]"
                />
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-[var(--ink)]">
                    {cfg.label}
                  </span>
                  <span className="block text-xs text-[var(--muted)]">
                    {cfg.description}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        {progress ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-[var(--divider)] bg-[var(--surface-subtle)] p-3"
          >
            <div className="font-mono-meta mb-1.5 flex items-center justify-between text-xs font-medium">
              <span>Membuat PDF...</span>
              <span>
                Halaman {progress.current} dari {progress.total}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--divider)]">
              <div
                className="h-full bg-[var(--accent)]"
                style={{
                  width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                }}
              />
            </div>
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-lg border border-[var(--danger)] bg-[var(--danger-bg)] p-3 text-sm text-[var(--danger)]"
          >
            {errorMessage}
          </div>
        ) : null}

        {statusMessage ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-[var(--success)] bg-[var(--success-bg)] p-3 text-sm font-medium text-[var(--success)]"
          >
            {statusMessage}
          </div>
        ) : null}

        {readyToShare && readyToShare.length > 0 ? (
          <button
            type="button"
            onClick={() => void handleShareTapNow()}
            className="motion-transition inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-bold text-white hover:bg-[var(--accent-hover)]"
          >
            <ShareDocIcon className="w-5 h-5" />
            <span>Buka Menu Share (WA / Files)</span>
          </button>
        ) : null}

        <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
          {shareSupported ? (
            <button
              type="button"
              disabled={working || totalPages === 0}
              onClick={() => void handleRunExport('share')}
              className="motion-transition inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              <ShareDocIcon className="w-5 h-5" />
              <span>{isMultiDoc && outputMode === 'separate' ? `Bagikan (${exportDocs.length} PDF)` : 'Bagikan PDF'}</span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={working || totalPages === 0}
            onClick={() => void handleRunExport('download')}
            className={`motion-transition inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-60 ${
              shareSupported
                ? 'border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                : 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
            }`}
          >
            <DownloadDocIcon className="w-5 h-5" />
            <span>
              {isMultiDoc && outputMode === 'separate' ? `Unduh (${exportDocs.length} PDF)` : 'Unduh PDF'}
            </span>
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[var(--muted)]">
          {shareSupported
            ? 'Lewat Bagikan PDF, pilih WhatsApp, Telegram, Email, Google Drive, atau Simpan ke File.'
            : singleShareSupported && isMultiDoc && outputMode === 'separate'
              ? 'Browser ini belum mendukung share banyak file sekaligus. Pilih Gabung 1 PDF untuk langsung share ke WhatsApp atau Save to Files, atau pakai Unduh.'
              : 'Di Safari iOS / Android Chrome lewat HTTPS, tombol Bagikan PDF membuka menu Share ke WhatsApp dan Save to Files.'}
        </p>
      </div>
    </Modal>
  );
};
