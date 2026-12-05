import type { FilterType, QuadPoints, RotationDegrees } from '../types/scanner';
import { blobToImageData, imageDataToJpegBlob } from '../utils/imageDecode';
import type { WorkerRequest, WorkerResponse } from './opencv.worker';

export interface ProcessedPageOutput {
  quad: QuadPoints;
  detected: boolean;
  confidence: number;
  processedBlob: Blob;
  thumbBlob?: Blob;
  width: number;
  height: number;
}

class OpenCvWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (res: WorkerResponse) => void; reject: (err: Error) => void }
  >();
  private initPromise: Promise<void> | null = null;
  private jobChain: Promise<unknown> = Promise.resolve();
  private overlayBusy = false;

  private resetWorker(reason: Error): void {
    for (const entry of this.pending.values()) {
      entry.reject(reason);
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.initPromise = null;
    this.overlayBusy = false;
  }

  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./opencv.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const entry = this.pending.get(res.id);
        if (!entry) return;
        this.pending.delete(res.id);
        if (res.ok) {
          entry.resolve(res);
        } else {
          entry.reject(new Error(res.error));
        }
      };
      this.worker.onerror = (event) => {
        this.resetWorker(new Error(event.message || 'Web Worker mengalami kegagalan'));
      };
      this.worker.onmessageerror = () => {
        this.resetWorker(new Error('Gagal membaca respons dari Web Worker'));
      };
    }
    return this.worker;
  }

  private sendRaw(req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    const worker = this.getWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      try {
        worker.postMessage(req, transfer);
      } catch (err) {
        this.pending.delete(req.id);
        reject(err instanceof Error ? err : new Error('Gagal mengirim pesan ke Web Worker'));
      }
    });
  }

  private enqueueHeavy<T>(task: () => Promise<T>): Promise<T> {
    const run = this.jobChain.then(task, task);
    this.jobChain = run.catch(() => undefined);
    return run;
  }

  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    const baseUrl = import.meta.env.BASE_URL || '/';
    const id = this.nextId++;
    this.initPromise = this.sendRaw({ id, type: 'init', baseUrl })
      .then(() => undefined)
      .catch((err) => {
        this.initPromise = null;
        throw err;
      });
    return this.initPromise;
  }

  isOverlayAvailable(): boolean {
    return !this.overlayBusy && this.pending.size === 0;
  }

  /**
   * Skippable single-slot edge detection for 5 FPS live camera overlay.
   * Returns null if a previous overlay check or heavy job is still running.
   */
  async detectOverlayFrame(
    rgba: ArrayBuffer,
    width: number,
    height: number,
  ): Promise<{ quad: QuadPoints; detected: boolean; confidence: number } | null> {
    if (this.overlayBusy || this.pending.size > 0) {
      return null;
    }
    this.overlayBusy = true;
    try {
      await this.init();
      const id = this.nextId++;
      const res = await this.sendRaw(
        { id, type: 'detectOverlay', rgba, width, height },
        [rgba],
      );
      if (res.ok && res.type === 'detectOverlay') {
        return { quad: res.quad, detected: res.detected, confidence: res.confidence };
      }
      return null;
    } catch {
      return null;
    } finally {
      this.overlayBusy = false;
    }
  }

  async detectQuadFromBlob(
    rawBlob: Blob,
  ): Promise<{ quad: QuadPoints; detected: boolean; confidence: number }> {
    return this.enqueueHeavy(async () => {
      await this.init();
      const imgData = await blobToImageData(rawBlob, 640);
      const buffer = imgData.data.buffer.slice(0);
      const id = this.nextId++;
      const res = await this.sendRaw(
        { id, type: 'detectQuad', rgba: buffer, width: imgData.width, height: imgData.height },
        [buffer],
      );
      if (!res.ok || res.type !== 'detectQuad') {
        throw new Error('Gagal mendeteksi sudut dokumen');
      }
      return { quad: res.quad, detected: res.detected, confidence: res.confidence };
    });
  }

  async processRawPage(params: {
    rawBlob: Blob;
    quad?: QuadPoints;
    fallbackQuad?: QuadPoints;
    filterType: FilterType;
    rotationDegrees: RotationDegrees;
    maxLongSide?: number;
    thumbLongSide?: number;
  }): Promise<ProcessedPageOutput> {
    return this.enqueueHeavy(async () => {
      await this.init();
      const maxLongSide = params.maxLongSide ?? 2048;
      const thumbLongSide = params.thumbLongSide ?? 320;
      const imgData = await blobToImageData(params.rawBlob, maxLongSide);
      const buffer = imgData.data.buffer.slice(0);
      const id = this.nextId++;
      const res = await this.sendRaw(
        {
          id,
          type: 'processRawPage',
          rgba: buffer,
          width: imgData.width,
          height: imgData.height,
          quad: params.quad,
          fallbackQuad: params.fallbackQuad,
          filterType: params.filterType,
          rotationDegrees: params.rotationDegrees,
          maxLongSide,
          thumbLongSide,
        },
        [buffer],
      );

      if (!res.ok || res.type !== 'processRawPage') {
        throw new Error('Gagal memproses halaman dokumen');
      }

      const processedBlob = await imageDataToJpegBlob(
        res.processedBuffer,
        res.processedWidth,
        res.processedHeight,
        0.88,
      );
      const thumbBlob =
        res.thumbBuffer && res.thumbWidth && res.thumbHeight
          ? await imageDataToJpegBlob(res.thumbBuffer, res.thumbWidth, res.thumbHeight, 0.78)
          : undefined;

      return {
        quad: res.quad,
        detected: res.detected,
        confidence: res.confidence,
        processedBlob,
        thumbBlob,
        width: res.processedWidth,
        height: res.processedHeight,
      };
    });
  }

  async refilterRawPage(params: {
    rawBlob: Blob;
    quad: QuadPoints;
    filterType: FilterType;
    rotationDegrees: RotationDegrees;
    maxLongSide?: number;
    generateThumb?: boolean;
  }): Promise<ProcessedPageOutput> {
    return this.enqueueHeavy(async () => {
      await this.init();
      const maxLongSide = params.maxLongSide ?? 2048;
      const imgData = await blobToImageData(params.rawBlob, maxLongSide);
      const buffer = imgData.data.buffer.slice(0);
      const id = this.nextId++;
      const res = await this.sendRaw(
        {
          id,
          type: 'refilterRawPage',
          rgba: buffer,
          width: imgData.width,
          height: imgData.height,
          quad: params.quad,
          filterType: params.filterType,
          rotationDegrees: params.rotationDegrees,
          maxLongSide,
          thumbLongSide: params.generateThumb ? 320 : undefined,
        },
        [buffer],
      );

      if (!res.ok || res.type !== 'refilterRawPage') {
        throw new Error('Gagal menerapkan filter');
      }

      const processedBlob = await imageDataToJpegBlob(
        res.processedBuffer,
        res.processedWidth,
        res.processedHeight,
        0.88,
      );
      const thumbBlob =
        res.thumbBuffer && res.thumbWidth && res.thumbHeight
          ? await imageDataToJpegBlob(res.thumbBuffer, res.thumbWidth, res.thumbHeight, 0.78)
          : undefined;

      return {
        quad: res.quad,
        detected: res.detected,
        confidence: res.confidence,
        processedBlob,
        thumbBlob,
        width: res.processedWidth,
        height: res.processedHeight,
      };
    });
  }
}

export const opencvClient = new OpenCvWorkerClient();
