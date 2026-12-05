import React, { useEffect, useState } from 'react';
import type { PageRecord } from '../types/scanner';
import { useObjectUrl } from '../utils/objectUrl';
import { Modal } from './Modal';
import { BackArrowIcon, ForwardArrowIcon } from './Icons';

interface ReorderTileProps {
  page: PageRecord;
  index: number;
  total: number;
  isDragging: boolean;
  onDragStart: () => void;
  onDragEnter: () => void;
  onDragEnd: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
}

const ReorderTile: React.FC<ReorderTileProps> = ({
  page,
  index,
  total,
  isDragging,
  onDragStart,
  onDragEnter,
  onDragEnd,
  onMoveLeft,
  onMoveRight,
}) => {
  const thumbUrl = useObjectUrl(page.thumbBlob);

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragEnd={onDragEnd}
      className={`flex flex-col gap-2 rounded-lg border p-2 ${
        isDragging
          ? 'border-[var(--accent)] bg-[var(--surface-subtle)] opacity-75'
          : 'border-[var(--divider)] bg-[var(--bg)]'
      }`}
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded border border-[var(--divider)] bg-white">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={`Pratinjau halaman ${index + 1}`}
            width={page.width}
            height={page.height}
            className="h-full w-full object-contain"
          />
        ) : null}
        <span className="font-mono-meta absolute left-1.5 top-1.5 rounded bg-[var(--ink)] px-1.5 py-0.5 text-xs font-semibold text-[var(--surface)]">
          {String(index + 1).padStart(2, '0')}
        </span>
      </div>

      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={onMoveLeft}
          disabled={index === 0}
          aria-label={`Geser halaman ${index + 1} ke posisi sebelumnya`}
          className="motion-transition inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
        >
          <BackArrowIcon className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onMoveRight}
          disabled={index === total - 1}
          aria-label={`Geser halaman ${index + 1} ke posisi berikutnya`}
          className="motion-transition inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
        >
          <ForwardArrowIcon className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

interface ReorderModalProps {
  open: boolean;
  onClose: () => void;
  pages: PageRecord[];
  onSaveOrder: (orderedIds: string[]) => Promise<void>;
}

export const ReorderModal: React.FC<ReorderModalProps> = ({
  open,
  onClose,
  pages,
  onSaveOrder,
}) => {
  const [ordered, setOrdered] = useState<PageRecord[]>(pages);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setOrdered(pages);
      setDragIndex(null);
      setSaving(false);
    }
  }, [open, pages]);

  const swap = (from: number, to: number) => {
    if (to < 0 || to >= ordered.length || from === to) return;
    const copy = [...ordered];
    const [moved] = copy.splice(from, 1);
    copy.splice(to, 0, moved);
    setOrdered(copy);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveOrder(ordered.map((p) => p.id));
      onClose();
    } catch {
      // Error surfaced via parent handler; keep modal open
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Urutan halaman" maxWidthClass="max-w-xl">
      <p className="mb-3 text-sm text-[var(--muted)]">
        Geser halaman atau pakai tombol panah kiri/kanan untuk mengubah urutan.
      </p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {ordered.map((page, index) => (
          <ReorderTile
            key={page.id}
            page={page}
            index={index}
            total={ordered.length}
            isDragging={dragIndex === index}
            onDragStart={() => setDragIndex(index)}
            onDragEnter={() => {
              if (dragIndex !== null && dragIndex !== index) {
                swap(dragIndex, index);
                setDragIndex(index);
              }
            }}
            onDragEnd={() => setDragIndex(null)}
            onMoveLeft={() => swap(index, index - 1)}
            onMoveRight={() => swap(index, index + 1)}
          />
        ))}
      </div>

      <div className="mt-5 flex items-center justify-end gap-3 border-t border-[var(--divider)] pt-4">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="motion-transition min-h-[44px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
        >
          Batal
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="motion-transition min-h-[44px] rounded-lg bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {saving ? 'Menyimpan...' : 'Simpan Urutan'}
        </button>
      </div>
    </Modal>
  );
};
