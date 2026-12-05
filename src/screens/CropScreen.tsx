import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addPagesToDocument,
  createDocument,
  getDocumentWithPages,
  updatePage,
} from '../db/repository';
import { useAppStore } from '../store/useAppStore';
import type { FilterType, Point, QuadPoints, RotationDegrees } from '../types/scanner';
import { rotateImageBlob } from '../utils/imageDecode';
import { useObjectUrl } from '../utils/objectUrl';
import { opencvClient } from '../worker/client';
import {
  clampPoint,
  computeFittedBox,
  fullFrameQuad,
  nextRotation,
  orderQuadPoints,
  rotateQuadClockwise,
  rotateQuadCounterClockwise,
} from '../worker/geometry';
import {
  CheckIcon,
  CloseIcon,
  RotateCwIcon,
  ScanFrameIcon,
} from '../components/Icons';

interface CropScreenProps {
  mode: 'new-single' | 're-crop';
  documentId?: string;
  pageId?: string;
  rawBlob: Blob;
  rawWidth: number;
  rawHeight: number;
  initialQuad: QuadPoints;
  initialRotation?: RotationDegrees;
}

const HANDLE_LABELS = [
  'Sudut kiri atas',
  'Sudut kanan atas',
  'Sudut kanan bawah',
  'Sudut kiri bawah',
];

function lerpPoint(a: Point, b: Point, t: number): Point {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

function rotateQuadClockwiseSteps(quad: QuadPoints, steps: number): QuadPoints {
  let current = orderQuadPoints(quad);
  const count = ((steps % 4) + 4) % 4;
  for (let i = 0; i < count; i++) {
    current = rotateQuadClockwise(current);
  }
  return current;
}

function getRotatedDimensions(
  w: number,
  h: number,
  deg: RotationDegrees,
): { w: number; h: number } {
  return deg === 90 || deg === 270 ? { w: h, h: w } : { w, h };
}

export const CropScreen: React.FC<CropScreenProps> = ({
  mode,
  documentId,
  pageId,
  rawBlob,
  rawWidth,
  rawHeight,
  initialQuad,
  initialRotation = 0,
}) => {
  const setScreen = useAppStore((s) => s.setScreen);
  const goHome = useAppStore((s) => s.goHome);
  const setGlobalError = useAppStore((s) => s.setGlobalError);

  const mainStageRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const decodedImgRef = useRef<HTMLImageElement | null>(null);
  const renderedRotationRef = useRef<RotationDegrees>(0);

  const [displayBlob, setDisplayBlob] = useState<Blob>(rawBlob);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number }>(() =>
    getRotatedDimensions(rawWidth, rawHeight, initialRotation),
  );
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({
    w: 335,
    h: 520,
  });

  const [quad, setQuad] = useState<QuadPoints>(() =>
    rotateQuadClockwiseSteps(initialQuad, initialRotation / 90),
  );
  const [rotation, setRotation] = useState<RotationDegrees>(initialRotation);
  const [rotating, setRotating] = useState(false);
  const [activeHandle, setActiveHandle] = useState<number | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const imageUrl = useObjectUrl(displayBlob);

  useEffect(() => {
    renderedRotationRef.current = 0;
    setDisplayBlob(rawBlob);
    setNaturalDims(getRotatedDimensions(rawWidth, rawHeight, initialRotation));
    setRotation(initialRotation);
    setQuad(rotateQuadClockwiseSteps(initialQuad, initialRotation / 90));
  }, [rawBlob, rawWidth, rawHeight, initialQuad, initialRotation]);

  // Measure available container space precisely so stageRef never has object-contain letterboxing
  useEffect(() => {
    const el = mainStageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageBounds({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Visually rotate display preview when user taps Putar or enters with initialRotation
  useEffect(() => {
    if (rotation === 0) {
      renderedRotationRef.current = 0;
      setDisplayBlob(rawBlob);
      setNaturalDims({ w: rawWidth, h: rawHeight });
      setRotating(false);
      return;
    }
    let cancelled = false;
    setRotating(true);
    void rotateImageBlob(rawBlob, rotation, 0.9)
      .then((res) => {
        if (!cancelled) {
          renderedRotationRef.current = rotation;
          setDisplayBlob(res.blob);
          setNaturalDims({ w: res.width, h: res.height });
          setRotating(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          const fallbackRot = renderedRotationRef.current;
          const deltaSteps = (((rotation - fallbackRot) / 90) % 4 + 4) % 4;
          if (deltaSteps > 0) {
            setQuad((q) => rotateQuadCounterClockwise(q, deltaSteps));
          }
          setRotation(fallbackRot);
          setErrorMsg('Gagal memutar pratinjau gambar.');
          setRotating(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rawBlob, rawWidth, rawHeight, rotation]);

  useEffect(() => {
    if (!imageUrl) {
      decodedImgRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      decodedImgRef.current = img;
    };
    img.src = imageUrl;
    return () => {
      decodedImgRef.current = null;
    };
  }, [imageUrl]);

  const handleCancel = useCallback(() => {
    if (documentId) {
      setScreen({ name: 'editor', documentId, initialPageId: pageId });
    } else {
      goHome();
    }
  }, [documentId, pageId, setScreen, goHome]);

  // Close with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        e.preventDefault();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applying, handleCancel]);

  // Draw 2x magnifying loupe whenever active handle moves
  useEffect(() => {
    if (activeHandle === null) return;
    const canvas = loupeCanvasRef.current;
    const img = decodedImgRef.current;
    if (!canvas || !img) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 112;
    const zoom = 2.1;
    const pt = quad[activeHandle];
    const imgW = img.naturalWidth || naturalDims.w;
    const imgH = img.naturalHeight || naturalDims.h;
    const cx = pt.x * imgW;
    const cy = pt.y * imgH;
    const sampleRadius = Math.max(24, Math.min(imgW, imgH) * 0.14) / zoom;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#141311';
    ctx.fillRect(0, 0, size, size);

    ctx.drawImage(
      img,
      cx - sampleRadius,
      cy - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      0,
      0,
      size,
      size,
    );

    ctx.strokeStyle = '#F26B52';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size / 2, 12);
    ctx.lineTo(size / 2, size - 12);
    ctx.moveTo(12, size / 2);
    ctx.lineTo(size - 12, size / 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 5, 0, Math.PI * 2);
    ctx.stroke();
  }, [activeHandle, quad, naturalDims]);

  const updateHandleFromClientPos = (index: number, clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    const nextPt = clampPoint({ x: nx, y: ny });

    setQuad((prev) => {
      const copy: [Point, Point, Point, Point] = [prev[0], prev[1], prev[2], prev[3]];
      copy[index] = nextPt;
      return copy;
    });
  };

  const nudgeHandle = (index: number, dx: number, dy: number) => {
    setQuad((prev) => {
      const copy: [Point, Point, Point, Point] = [prev[0], prev[1], prev[2], prev[3]];
      copy[index] = clampPoint({ x: prev[index].x + dx, y: prev[index].y + dy });
      return copy;
    });
  };

  const handleAutoDetect = async () => {
    setDetecting(true);
    setErrorMsg(null);
    try {
      const res = await opencvClient.detectQuadFromBlob(rawBlob);
      let nextQuad = res.quad;
      const steps = rotation / 90;
      for (let i = 0; i < steps; i++) {
        nextQuad = rotateQuadClockwise(nextQuad);
      }
      setQuad(nextQuad);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mendeteksi sudut kertas.',
      );
    } finally {
      setDetecting(false);
    }
  };

  const handleRotateStep = () => {
    setRotation((r) => nextRotation(r));
    setQuad((q) => rotateQuadClockwise(q));
  };

  const handleApply = async () => {
    setApplying(true);
    setErrorMsg(null);
    try {
      // Un-rotate visually adjusted quad back into rawBlob coordinate space
      const rawSpaceQuad = rotateQuadCounterClockwise(quad, rotation / 90);

      let filterToApply: FilterType = 'magic';

      if (mode === 're-crop' && documentId && pageId) {
        const loaded = await getDocumentWithPages(documentId);
        const existingPage = loaded?.pages.find((p) => p.id === pageId);
        if (existingPage) {
          filterToApply = existingPage.filterType;
        }
      } else if (documentId) {
        const loaded = await getDocumentWithPages(documentId);
        if (loaded) {
          filterToApply = loaded.document.defaultFilter;
        }
      }

      const finalRotation: RotationDegrees = rotation;

      const processed = await opencvClient.processRawPage({
        rawBlob,
        quad: rawSpaceQuad,
        filterType: filterToApply,
        rotationDegrees: finalRotation,
      });

      if (mode === 're-crop' && documentId && pageId) {
        await updatePage(pageId, {
          quadPoints: rawSpaceQuad,
          processedBlob: processed.processedBlob,
          thumbBlob: processed.thumbBlob ?? processed.processedBlob,
          rotationDegrees: finalRotation,
          width: processed.width,
          height: processed.height,
        });
        setScreen({ name: 'editor', documentId, initialPageId: pageId });
        return;
      }

      const pageInput = {
        rawBlob,
        quadPoints: rawSpaceQuad,
        processedBlob: processed.processedBlob,
        thumbBlob: processed.thumbBlob ?? processed.processedBlob,
        filterType: filterToApply,
        rotationDegrees: finalRotation,
        width: processed.width,
        height: processed.height,
      };

      if (documentId) {
        const added = await addPagesToDocument(documentId, [pageInput]);
        setScreen({
          name: 'editor',
          documentId,
          initialPageId: added[0]?.id,
        });
      } else {
        const created = await createDocument({
          defaultFilter: filterToApply,
          pages: [pageInput],
        });
        setScreen({
          name: 'editor',
          documentId: created.document.id,
          initialPageId: created.pages[0]?.id,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal memproses potongan dokumen.';
      setErrorMsg(message);
      setGlobalError(message);
      setApplying(false);
    }
  };

  const fitted = useMemo(
    () => computeFittedBox(stageBounds.w, stageBounds.h, naturalDims.w, naturalDims.h),
    [stageBounds.w, stageBounds.h, naturalDims.w, naturalDims.h],
  );

  const polygonPoints = quad.map((p) => `${p.x * 100} ${p.y * 100}`).join(' ');
  const loupeOnRight = activeHandle !== null && quad[activeHandle].x < 0.5;

  // Rule-of-thirds alignment lines inside quad during handle drag
  const gridLines = useMemo(() => {
    if (activeHandle === null) return [];
    const [tl, tr, br, bl] = quad;
    return [1 / 3, 2 / 3].flatMap((t) => {
      const top = lerpPoint(tl, tr, t);
      const bottom = lerpPoint(bl, br, t);
      const left = lerpPoint(tl, bl, t);
      const right = lerpPoint(tr, br, t);
      return [
        { x1: top.x * 100, y1: top.y * 100, x2: bottom.x * 100, y2: bottom.y * 100 },
        { x1: left.x * 100, y1: left.y * 100, x2: right.x * 100, y2: right.y * 100 },
      ];
    });
  }, [activeHandle, quad]);

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--bg)] text-[var(--ink)]">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--divider)] bg-[var(--surface)] px-4 py-3 safe-pt">
        <button
          type="button"
          onClick={handleCancel}
          disabled={applying}
          className="motion-transition inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
        >
          <CloseIcon className="w-4 h-4" />
          <span>Batal</span>
        </button>

        <h1 className="text-sm font-bold tracking-tight text-[var(--ink)]">
          Atur sudut kertas
        </h1>

        <button
          type="button"
          onClick={() => void handleApply()}
          disabled={applying || detecting || rotating}
          className="motion-transition inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-sm font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          <CheckIcon className="w-4 h-4" />
          <span>{applying ? 'Memproses...' : 'Terapkan'}</span>
        </button>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="mx-4 mt-2 rounded-lg border border-[var(--danger)] bg-[var(--danger-bg)] px-3 py-2 text-xs font-medium text-[var(--danger)]"
        >
          {errorMsg}
        </div>
      ) : null}

      <main className="relative flex flex-1 flex-col overflow-hidden bg-[var(--surface-subtle)] p-5">
        {activeHandle !== null ? (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-4 z-30 overflow-hidden rounded-full border-2 border-[var(--accent)] bg-[var(--surface)] shadow-xl ${
              loupeOnRight ? 'right-4' : 'left-4'
            }`}
          >
            <canvas
              ref={loupeCanvasRef}
              width={112}
              height={112}
              className="block h-[112px] w-[112px]"
            />
          </div>
        ) : null}

        <div
          ref={mainStageRef}
          className="relative flex flex-1 items-center justify-center overflow-hidden"
        >
          <div
            ref={stageRef}
            className="relative select-none"
            style={{ width: fitted.width, height: fitted.height }}
          >
            {imageUrl ? (
              <img
                src={imageUrl}
                alt="Dokumen untuk disesuaikan sudut potongnya"
                width={naturalDims.w}
                height={naturalDims.h}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight });
                  }
                }}
                className="block h-full w-full rounded"
              />
            ) : null}

            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <defs>
                <mask id="kertas-crop-mask">
                  <rect x="0" y="0" width="100" height="100" fill="white" />
                  <polygon points={polygonPoints} fill="black" />
                </mask>
              </defs>
              <rect
                x="0"
                y="0"
                width="100"
                height="100"
                fill="rgba(0, 0, 0, 0.55)"
                mask="url(#kertas-crop-mask)"
              />
              {gridLines.map((line, i) => (
                <line
                  key={i}
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke="rgba(255, 255, 255, 0.55)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <polygon
                points={polygonPoints}
                fill="none"
                stroke="var(--accent-text)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {quad.map((pt, index) => (
              <button
                key={HANDLE_LABELS[index]}
                type="button"
                aria-label={`${HANDLE_LABELS[index]} (${Math.round(pt.x * 100)}%, ${Math.round(pt.y * 100)}%). Gunakan tombol panah untuk menggeser.`}
                onPointerDown={(e) => {
                  if (!e.isPrimary) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setActiveHandle(index);
                  updateHandleFromClientPos(index, e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (activeHandle !== index) return;
                  updateHandleFromClientPos(index, e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (activeHandle === index) {
                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    setActiveHandle(null);
                  }
                }}
                onPointerCancel={() => setActiveHandle(null)}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 0.0025 : 0.015;
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    nudgeHandle(index, -step, 0);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    nudgeHandle(index, step, 0);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    nudgeHandle(index, 0, -step);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    nudgeHandle(index, 0, step);
                  }
                }}
                style={{
                  left: `${pt.x * 100}%`,
                  top: `${pt.y * 100}%`,
                  touchAction: 'none',
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--accent-text)]"
              >
                <span
                  className={`h-5 w-5 rounded-full border-2 shadow-md ${
                    activeHandle === index
                      ? 'scale-125 border-white bg-[var(--accent)]'
                      : 'border-[var(--accent)] bg-white'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>
      </main>

      <footer className="border-t border-[var(--divider)] bg-[var(--surface)] px-4 py-3 safe-pb">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-2">
          <button
            type="button"
            disabled={detecting || applying}
            onClick={() => void handleAutoDetect()}
            className="motion-transition inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <ScanFrameIcon className="w-4 h-4" />
            <span>{detecting ? 'Mendeteksi...' : 'Auto'}</span>
          </button>

          <button
            type="button"
            disabled={applying}
            onClick={() => setQuad(fullFrameQuad())}
            className="motion-transition inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            Penuh
          </button>

          <button
            type="button"
            disabled={applying || rotating}
            onClick={handleRotateStep}
            className="motion-transition inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
          >
            <RotateCwIcon className="w-4 h-4" />
            <span>Putar {rotation}°</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
