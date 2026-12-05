import React, { useCallback, useEffect, useRef, useState } from 'react';
import { addPagesToDocument, createDocument } from '../db/repository';
import { handleImportedFiles, openSingleImageInCrop } from '../services/capturePipeline';
import { useAppStore } from '../store/useAppStore';
import type { QuadPoints } from '../types/scanner';
import { canvasToJpegBlob } from '../utils/imageDecode';
import { useObjectUrl } from '../utils/objectUrl';
import { opencvClient } from '../worker/client';
import { computeFittedBox, maxQuadDelta, smoothQuad } from '../worker/geometry';
import {
  CameraLensIcon,
  CheckIcon,
  CloseIcon,
  GalleryImportIcon,
  ScanFrameIcon,
  TorchIcon,
} from '../components/Icons';

interface CameraScreenProps {
  appendToDocId?: string;
}

type TrackingPhase = 'searching' | 'tracking' | 'locked';

export const CameraScreen: React.FC<CameraScreenProps> = ({ appendToDocId }) => {
  const setScreen = useAppStore((s) => s.setScreen);
  const goHome = useAppStore((s) => s.goHome);

  const videoRef = useRef<HTMLVideoElement>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureQueueRef = useRef<Promise<void>>(Promise.resolve());
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error'>('starting');
  const [videoReady, setVideoReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);
  const [batchMode, setBatchMode] = useState(false);
  const [capturingSingle, setCapturingSingle] = useState(false);

  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 1080, h: 1920 });
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 360, h: 520 });
  const [overlayQuad, setOverlayQuad] = useState<QuadPoints | null>(null);
  const [trackingPhase, setTrackingPhase] = useState<TrackingPhase>('searching');

  const [sessionDocId, setSessionDocId] = useState<string | undefined>(appendToDocId);
  const sessionDocIdRef = useRef<string | undefined>(appendToDocId);
  const [capturedCount, setCapturedCount] = useState(0);
  const [pendingJobs, setPendingJobs] = useState(0);
  const [lastThumbBlob, setLastThumbBlob] = useState<Blob | null>(null);
  const [shutterFlash, setShutterFlash] = useState(false);

  const smoothedQuadRef = useRef<QuadPoints | null>(null);
  const missedFramesRef = useRef(0);
  const stableFramesRef = useRef(0);
  const lastAutoCaptureAtRef = useRef(0);
  const autoCaptureRef = useRef(autoCaptureEnabled);
  const batchModeRef = useRef(batchMode);
  const capturingSingleRef = useRef(capturingSingle);
  const pendingJobsRef = useRef(pendingJobs);
  const closingRef = useRef(false);

  const lastThumbUrl = useObjectUrl(lastThumbBlob);

  useEffect(() => {
    sessionDocIdRef.current = sessionDocId;
  }, [sessionDocId]);

  useEffect(() => {
    autoCaptureRef.current = autoCaptureEnabled;
  }, [autoCaptureEnabled]);

  useEffect(() => {
    batchModeRef.current = batchMode;
  }, [batchMode]);

  useEffect(() => {
    capturingSingleRef.current = capturingSingle;
  }, [capturingSingle]);

  useEffect(() => {
    pendingJobsRef.current = pendingJobs;
  }, [pendingJobs]);

  const syncVideoDimensions = useCallback((video: HTMLVideoElement | null) => {
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    setVideoDims({ w: video.videoWidth, h: video.videoHeight });
    setVideoReady(true);
  }, []);

  // Measure viewfinder box precisely so video & SVG polygon align 1:1 with zero object-cover drift
  useEffect(() => {
    const el = stageContainerRef.current;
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
  }, [cameraState]);

  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraState('error');
        setCameraError(
          'Browser atau koneksi saat ini belum bisa membuka kamera langsung (butuh HTTPS). Pakai tombol Kamera HP atau Galeri di bawah.',
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          if (cancelled) return;
          syncVideoDimensions(video);
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            focusMode?: string[];
          };
          setTorchSupported(Boolean(caps.torch));
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            try {
              await track.applyConstraints({
                advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
              });
            } catch {
              // Ignore devices that reject explicit continuous focus constraint
            }
          }
        }

        setCameraState('active');
      } catch (err) {
        if (cancelled) return;
        setCameraState('error');
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Akses kamera belum diizinkan. Aktifkan izin kamera di browser, atau pakai Kamera HP / Galeri.'
            : 'Kamera web tidak bisa dibuka di perangkat ini. Pakai Kamera HP atau Galeri.';
        setCameraError(msg);
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [syncVideoDimensions]);

  const captureFrame = useCallback(
    (hintQuad?: QuadPoints | null) => {
      const video = videoRef.current;
      if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) {
        setCaptureError('Kamera belum siap memotret. Tunggu sebentar lalu coba lagi.');
        return;
      }
      if (capturingSingleRef.current) return;

      setCaptureError(null);
      setShutterFlash(true);
      window.setTimeout(() => setShutterFlash(false), 120);

      const canvas = document.createElement('canvas');
      const maxLong = 2048;
      const scale = Math.min(1, maxLong / Math.max(video.videoWidth, video.videoHeight));
      const cw = Math.max(1, Math.round(video.videoWidth * scale));
      const ch = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.width = cw;
      canvas.height = ch;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        setCaptureError('Gagal membaca frame kamera dari perangkat.');
        return;
      }
      ctx.drawImage(video, 0, 0, cw, ch);

      // Encode and immediately release uncompressed canvas bitmap RAM for Safari iOS stability
      const jpegPromise = canvasToJpegBlob(canvas, 0.92).finally(() => {
        canvas.width = 0;
        canvas.height = 0;
      });

      const fallbackQuad = hintQuad ?? smoothedQuadRef.current ?? undefined;

      // Single-page mode: capture directly into CropScreen so user confirms/adjusts edges immediately
      if (!batchModeRef.current) {
        capturingSingleRef.current = true;
        setCapturingSingle(true);
        void (async () => {
          try {
            const frameBlob = await jpegPromise;
            await openSingleImageInCrop(frameBlob, {
              appendToDocId: sessionDocIdRef.current,
              fallbackQuad,
              preDecoded: { blob: frameBlob, width: cw, height: ch },
            });
          } catch (err) {
            setCaptureError(
              err instanceof Error ? err.message : 'Gagal memproses foto kamera.',
            );
          } finally {
            capturingSingleRef.current = false;
            setCapturingSingle(false);
          }
        })();
        return;
      }

      // Batch mode: JPEG already queued for immediate release; process sequentially in worker
      setCapturedCount((c) => c + 1);
      setPendingJobs((p) => p + 1);

      captureQueueRef.current = captureQueueRef.current
        .then(async () => {
          const rawBlob = await jpegPromise;
          const processed = await opencvClient.processRawPage({
            rawBlob,
            fallbackQuad,
            filterType: 'magic',
            rotationDegrees: 0,
          });
          const pageInput = {
            rawBlob,
            quadPoints: processed.quad,
            processedBlob: processed.processedBlob,
            thumbBlob: processed.thumbBlob ?? processed.processedBlob,
            filterType: 'magic' as const,
            rotationDegrees: 0 as const,
            width: processed.width,
            height: processed.height,
          };

          setLastThumbBlob(pageInput.thumbBlob);

          if (!sessionDocIdRef.current) {
            const created = await createDocument({
              defaultFilter: 'magic',
              pages: [pageInput],
            });
            sessionDocIdRef.current = created.document.id;
            setSessionDocId(created.document.id);
          } else {
            await addPagesToDocument(sessionDocIdRef.current, [pageInput]);
          }
        })
        .catch((err) => {
          setCapturedCount((c) => Math.max(0, c - 1));
          setCaptureError(
            err instanceof Error ? err.message : 'Gagal memproses halaman hasil potret.',
          );
        })
        .finally(() => {
          setPendingJobs((p) => Math.max(0, p - 1));
        });
    },
    [],
  );

  // Throttled 5 FPS live edge detection overlay + EMA smoothing + steady auto-capture
  useEffect(() => {
    if (cameraState !== 'active') return;
    const canvas = document.createElement('canvas');
    let stopped = false;

    const timer = window.setInterval(async () => {
      if (stopped || capturingSingleRef.current || !opencvClient.isOverlayAvailable()) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth <= 0) return;

      const scale = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
      const sw = Math.max(32, Math.round(video.videoWidth * scale));
      const sh = Math.max(32, Math.round(video.videoHeight * scale));
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, sw, sh);
      const imgData = ctx.getImageData(0, 0, sw, sh);
      const buf = imgData.data.buffer.slice(0);
      const res = await opencvClient.detectOverlayFrame(buf, sw, sh);
      if (stopped || !res || capturingSingleRef.current) return;

      if (res.detected && res.confidence >= 0.42) {
        missedFramesRef.current = 0;
        const prev = smoothedQuadRef.current;
        const nextQuad = prev ? smoothQuad(prev, res.quad, 0.35, 0.08) : res.quad;

        if (prev && maxQuadDelta(prev, res.quad) < 0.018) {
          stableFramesRef.current += 1;
        } else {
          stableFramesRef.current = 0;
        }

        smoothedQuadRef.current = nextQuad;
        setOverlayQuad(nextQuad);

        if (stableFramesRef.current >= 3) {
          setTrackingPhase('locked');
          const now = Date.now();
          if (
            autoCaptureRef.current &&
            now - lastAutoCaptureAtRef.current > 2400 &&
            pendingJobsRef.current === 0 &&
            !capturingSingleRef.current
          ) {
            lastAutoCaptureAtRef.current = now;
            stableFramesRef.current = 0;
            captureFrame(nextQuad);
          }
        } else {
          setTrackingPhase('tracking');
        }
      } else {
        missedFramesRef.current += 1;
        stableFramesRef.current = 0;
        if (missedFramesRef.current >= 3) {
          smoothedQuadRef.current = null;
          setOverlayQuad(null);
          setTrackingPhase('searching');
        }
      }
    }, 220);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [cameraState, captureFrame]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleClose = async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      if (pendingJobsRef.current > 0) {
        await captureQueueRef.current;
      }
      if (appendToDocId) {
        setScreen({ name: 'editor', documentId: appendToDocId });
      } else if (sessionDocIdRef.current) {
        setScreen({ name: 'editor', documentId: sessionDocIdRef.current });
      } else {
        goHome();
      }
    } finally {
      closingRef.current = false;
    }
  };

  const handleFinish = async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      await captureQueueRef.current;
      const docId = sessionDocIdRef.current;
      if (docId) {
        setScreen({ name: 'editor', documentId: docId });
      } else {
        goHome();
      }
    } finally {
      closingRef.current = false;
    }
  };

  const fitted = computeFittedBox(stageBounds.w, stageBounds.h, videoDims.w, videoDims.h);
  const polygonPoints = overlayQuad
    ? overlayQuad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')
    : '';

  const statusText =
    trackingPhase === 'locked'
      ? autoCaptureEnabled
        ? 'Posisi pas, memotret...'
        : 'Tepi pas, siap potret'
      : trackingPhase === 'tracking'
        ? 'Dokumen terbaca, tahan sebentar'
        : 'Arahkan kamera ke dokumen';

  const showBatchStrip = batchMode || capturedCount > 0;

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--bg)] text-[var(--ink)]">
      <header className="flex items-center justify-between gap-1.5 border-b border-[var(--divider)] bg-[var(--surface)] px-3 py-3 safe-pt">
        <button
          type="button"
          onClick={() => void handleClose()}
          aria-label="Tutup kamera"
          className="motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
        >
          <CloseIcon className="w-4 h-4" />
          <span className="hidden sm:inline">Tutup</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={batchMode}
            aria-label={
              batchMode
                ? 'Mode banyak halaman aktif. Ketuk untuk pindah ke mode 1 halaman ke layar crop.'
                : 'Mode 1 halaman aktif. Ketuk untuk pindah ke mode banyak halaman.'
            }
            onClick={() => setBatchMode((v) => !v)}
            className={`motion-transition inline-flex min-h-[44px] items-center justify-center rounded-lg border px-2.5 text-xs font-semibold ${
              batchMode
                ? 'border-[var(--accent)] bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
                : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            {batchMode ? 'Batch' : '1 Hal'}
          </button>

          <button
            type="button"
            aria-pressed={autoCaptureEnabled}
            aria-label={
              autoCaptureEnabled
                ? 'Matikan potret otomatis saat stabil'
                : 'Aktifkan potret otomatis saat stabil'
            }
            onClick={() => setAutoCaptureEnabled((v) => !v)}
            className={`motion-transition inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
              autoCaptureEnabled
                ? 'border-[#166534] bg-[#166534] text-white'
                : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <ScanFrameIcon className="w-4 h-4" />
            <span>{autoCaptureEnabled ? 'Auto' : 'Manual'}</span>
          </button>

          {torchSupported ? (
            <button
              type="button"
              aria-pressed={torchOn}
              aria-label={torchOn ? 'Matikan lampu kilat' : 'Nyalakan lampu kilat'}
              onClick={() => void toggleTorch()}
              className={`motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border px-2.5 text-sm font-medium ${
                torchOn
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
                  : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <TorchIcon className="w-5 h-5" active={torchOn} />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => nativeCameraInputRef.current?.click()}
            aria-label="Gunakan kamera bawaan HP"
            className="motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <CameraLensIcon className="w-4 h-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Kamera HP</span>
          </button>

          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            aria-label="Impor dari galeri"
            className="motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <GalleryImportIcon className="w-4 h-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Galeri</span>
          </button>
        </div>
      </header>

      {captureError ? (
        <div
          role="alert"
          className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--danger)] bg-[var(--danger-bg)] px-3 py-2 text-xs font-medium text-[var(--danger)]"
        >
          <span>{captureError}</span>
          <button
            type="button"
            aria-label="Tutup pesan kesalahan kamera"
            onClick={() => setCaptureError(null)}
            className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded hover:bg-black/10"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      <main className="relative flex flex-1 flex-col overflow-hidden bg-[var(--surface-subtle)] px-3 py-2">
        {cameraState === 'error' ? (
          <div className="m-auto max-w-sm rounded-2xl border border-[var(--divider)] bg-[var(--surface)] p-6 text-center shadow-[var(--shadow-elev)]">
            <h1 className="text-base font-bold text-[var(--ink)]">Kamera web tidak tersedia</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">{cameraError}</p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => nativeCameraInputRef.current?.click()}
                className="motion-transition inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-white hover:bg-[var(--accent-hover)]"
              >
                <CameraLensIcon className="w-5 h-5" />
                <span>Buka Kamera HP</span>
              </button>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="motion-transition inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
              >
                <GalleryImportIcon className="w-5 h-5" />
                <span>Pilih Foto dari Galeri</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={stageContainerRef}
            className="relative flex flex-1 items-center justify-center overflow-hidden"
          >
            <div
              className="relative overflow-hidden rounded-2xl border border-[var(--divider)] bg-black shadow-sm"
              style={{ width: fitted.width, height: fitted.height }}
            >
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                width={videoDims.w}
                height={videoDims.h}
                onLoadedMetadata={(e) => syncVideoDimensions(e.currentTarget)}
                onLoadedData={(e) => syncVideoDimensions(e.currentTarget)}
                onPlaying={(e) => syncVideoDimensions(e.currentTarget)}
                className="block h-full w-full"
              />

              {/* Registration corner viewfinder brackets */}
              <div className="pointer-events-none absolute inset-4">
                <div className="absolute left-0 top-0 h-7 w-7 border-l-2 border-t-2 border-white/70" />
                <div className="absolute right-0 top-0 h-7 w-7 border-r-2 border-t-2 border-white/70" />
                <div className="absolute bottom-0 left-0 h-7 w-7 border-b-2 border-l-2 border-white/70" />
                <div className="absolute bottom-0 right-0 h-7 w-7 border-b-2 border-r-2 border-[#F26B52]" />
              </div>

              {overlayQuad ? (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  <polygon
                    points={polygonPoints}
                    fill={
                      trackingPhase === 'locked'
                        ? 'rgba(34, 197, 94, 0.18)'
                        : 'rgba(200, 64, 39, 0.16)'
                    }
                    stroke={trackingPhase === 'locked' ? '#22C55E' : '#F26B52'}
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              ) : null}

              <div className="pointer-events-none absolute left-3 right-3 top-3 flex justify-center">
                <span
                  role="status"
                  aria-live="polite"
                  className={`rounded-full px-3 py-1 text-xs font-semibold shadow ${
                    trackingPhase === 'locked'
                      ? 'bg-[#166534]/90 text-white'
                      : 'bg-black/75 text-[#F3EFE8]'
                  }`}
                >
                  {statusText}
                </span>
              </div>

              {shutterFlash ? (
                <div className="pointer-events-none absolute inset-0 bg-white/55" />
              ) : null}

              {cameraState === 'starting' || capturingSingle ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm font-medium text-white"
                >
                  {capturingSingle ? 'Membuka layar crop...' : 'Membuka kamera...'}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--divider)] bg-[var(--surface)] px-6 pb-4 pt-3 safe-pb">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4">
          <div className="flex min-w-[84px] items-center gap-2">
            {showBatchStrip ? (
              <div className="relative h-12 w-10 overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--surface-subtle)]">
                {lastThumbUrl ? (
                  <img
                    src={lastThumbUrl}
                    alt="Halaman terakhir dipotret"
                    width={40}
                    height={48}
                    className="h-full w-full object-cover"
                  />
                ) : null}
                <span className="font-mono-meta absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 text-[11px] font-bold text-white">
                  {capturedCount}
                </span>
              </div>
            ) : (
              <span className="text-xs font-medium text-[var(--muted)]">1 halaman</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => captureFrame(overlayQuad)}
            disabled={cameraState !== 'active' || !videoReady || capturingSingle}
            aria-label="Potret halaman dokumen"
            className="motion-transition flex h-16 w-16 items-center justify-center rounded-full border-4 border-[var(--ink)] bg-[var(--accent)] shadow-lg hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-40"
          >
            <span className="h-6 w-6 rounded-full bg-white/95" />
          </button>

          <div className="flex min-w-[84px] justify-end">
            {showBatchStrip ? (
              <button
                type="button"
                disabled={capturedCount === 0}
                onClick={() => void handleFinish()}
                className="motion-transition inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ink)] px-4 text-sm font-bold text-[var(--surface)] hover:opacity-90 disabled:opacity-35"
              >
                <CheckIcon className="w-4 h-4" />
                <span>
                  {pendingJobs > 0 ? `Proses (${capturedCount})` : `Selesai (${capturedCount})`}
                </span>
              </button>
            ) : null}
          </div>
        </div>
      </footer>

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
            void handleImportedFiles(picked, sessionDocIdRef.current).finally(() => {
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
            void handleImportedFiles(picked, sessionDocIdRef.current).finally(() => {
              inputEl.value = '';
            });
          } else {
            inputEl.value = '';
          }
        }}
      />
    </div>
  );
};
