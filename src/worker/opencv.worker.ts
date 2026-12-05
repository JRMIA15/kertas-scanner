/// <reference lib="webworker" />
import type { FilterType, QuadPoints, RotationDegrees } from '../types/scanner';
import {
  applyFilterMat,
  type CvInstance,
  detectDocumentQuad,
  matToRgbaTransfer,
  warpPerspectiveMat,
} from './imageOps';
import { withMatScope } from './matScope';

export type WorkerRequest =
  | { id: number; type: 'init'; baseUrl: string }
  | {
      id: number;
      type: 'detectOverlay';
      rgba: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      type: 'detectQuad';
      rgba: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      type: 'processRawPage';
      rgba: ArrayBuffer;
      width: number;
      height: number;
      quad?: QuadPoints;
      fallbackQuad?: QuadPoints;
      filterType: FilterType;
      rotationDegrees: RotationDegrees;
      maxLongSide: number;
      thumbLongSide: number;
    }
  | {
      id: number;
      type: 'refilterRawPage';
      rgba: ArrayBuffer;
      width: number;
      height: number;
      quad: QuadPoints;
      filterType: FilterType;
      rotationDegrees: RotationDegrees;
      maxLongSide: number;
      thumbLongSide?: number;
    };

export type WorkerResponse =
  | { id: number; ok: true; type: 'init' }
  | {
      id: number;
      ok: true;
      type: 'detectOverlay' | 'detectQuad';
      quad: QuadPoints;
      detected: boolean;
      confidence: number;
    }
  | {
      id: number;
      ok: true;
      type: 'processRawPage' | 'refilterRawPage';
      quad: QuadPoints;
      detected: boolean;
      confidence: number;
      processedBuffer: ArrayBuffer;
      processedWidth: number;
      processedHeight: number;
      thumbBuffer?: ArrayBuffer;
      thumbWidth?: number;
      thumbHeight?: number;
    }
  | { id: number; ok: false; error: string };

let cvInstance: CvInstance | null = null;
let cvInitPromise: Promise<CvInstance> | null = null;
let cachedBaseUrl = '/';

async function ensureOpenCv(baseUrl?: string): Promise<CvInstance> {
  if (baseUrl) {
    cachedBaseUrl = baseUrl;
  }
  if (cvInstance) return cvInstance;
  if (cvInitPromise) return cvInitPromise;

  const activeBaseUrl = cachedBaseUrl;
  cvInitPromise = (async () => {
    const normalizedBase = activeBaseUrl.endsWith('/') ? activeBaseUrl : `${activeBaseUrl}/`;
    const scriptUrl = `${normalizedBase}opencv/opencv.js`;
    const response = await fetch(scriptUrl);
    if (!response.ok) {
      throw new Error(`Gagal memuat mesin pemindai (${response.status})`);
    }
    const scriptText = await response.text();

    // Ensure Emscripten detects module Web Worker as worker environment rather than shell
    const workerGlobal = self as unknown as Record<string, unknown>;
    if (typeof workerGlobal.importScripts !== 'function') {
      workerGlobal.importScripts = () => {};
    }

    // Evaluate UMD script in global worker scope so `this === self` and `self.cv` is assigned
    (0, eval)(scriptText);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let candidate: any = workerGlobal.cv;
    if (!candidate) {
      throw new Error('OpenCV gagal menginisialisasi namespace cv');
    }

    if (candidate instanceof Promise) {
      candidate = await candidate;
    } else if (typeof candidate === 'object') {
      if (!candidate.Mat) {
        await new Promise<void>((resolve) => {
          if (typeof candidate.then === 'function') {
            candidate.then(() => resolve());
          } else {
            const prev = candidate.onRuntimeInitialized as (() => void) | undefined;
            candidate.onRuntimeInitialized = () => {
              prev?.();
              resolve();
            };
          }
        });
      }
      // Strip Emscripten's recursive pseudo-thenable so async return does not re-invoke `.then`
      if ('then' in candidate) {
        delete candidate.then;
      }
    }

    if (!candidate || typeof candidate.Mat !== 'function') {
      throw new Error('Runtime OpenCV WebAssembly tidak valid');
    }

    cvInstance = candidate;
    return candidate;
  })().catch((err) => {
    cvInitPromise = null;
    throw err;
  });

  return cvInitPromise;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') {
      await ensureOpenCv(msg.baseUrl);
      const reply: WorkerResponse = { id: msg.id, ok: true, type: 'init' };
      self.postMessage(reply);
      return;
    }

    const cv = await ensureOpenCv();

    if (msg.type === 'detectOverlay' || msg.type === 'detectQuad') {
      const rgbaArr = new Uint8ClampedArray(msg.rgba);
      const res = detectDocumentQuad(
        cv,
        rgbaArr,
        msg.width,
        msg.height,
        msg.type === 'detectOverlay' ? 360 : 512,
      );
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        type: msg.type,
        quad: res.quad,
        detected: res.detected,
        confidence: res.confidence,
      };
      self.postMessage(reply);
      return;
    }

    if (msg.type === 'processRawPage' || msg.type === 'refilterRawPage') {
      const rgbaArr = new Uint8ClampedArray(msg.rgba);
      const result = withMatScope((scope) => {
        let quad: QuadPoints;
        let detected = true;
        let confidence = 1;
        if (msg.quad) {
          quad = msg.quad;
        } else {
          const det = detectDocumentQuad(cv, rgbaArr, msg.width, msg.height, 512);
          if (det.detected) {
            quad = det.quad;
            detected = true;
            confidence = det.confidence;
          } else if (msg.type === 'processRawPage' && msg.fallbackQuad) {
            quad = msg.fallbackQuad;
            detected = true;
            confidence = 0.45;
          } else {
            quad = det.quad;
            detected = false;
            confidence = 0;
          }
        }

        const srcMat = scope.track(new cv.Mat(msg.height, msg.width, cv.CV_8UC4));
        srcMat.data.set(rgbaArr);

        const warped = scope.track(
          warpPerspectiveMat(
            cv,
            srcMat,
            quad,
            msg.rotationDegrees,
            msg.maxLongSide,
          ),
        );
        const filtered = scope.track(applyFilterMat(cv, warped, msg.filterType));
        const processed = matToRgbaTransfer(cv, filtered);

        const thumb = msg.thumbLongSide
          ? matToRgbaTransfer(cv, filtered, msg.thumbLongSide)
          : null;

        return { quad, detected, confidence, processed, thumb };
      });

      const transferables: Transferable[] = [result.processed.data.buffer];
      if (result.thumb) {
        transferables.push(result.thumb.data.buffer);
      }

      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        type: msg.type,
        quad: result.quad,
        detected: result.detected,
        confidence: result.confidence,
        processedBuffer: result.processed.data.buffer,
        processedWidth: result.processed.width,
        processedHeight: result.processed.height,
        thumbBuffer: result.thumb?.data.buffer,
        thumbWidth: result.thumb?.width,
        thumbHeight: result.thumb?.height,
      };
      self.postMessage(reply, transferables);
    }
  } catch (err) {
    const reply: WorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : 'Terjadi kesalahan pada mesin scanner',
    };
    self.postMessage(reply);
  }
};
