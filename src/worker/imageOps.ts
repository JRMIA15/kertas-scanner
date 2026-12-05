import type { FilterType, Point, QuadPoints, RotationDegrees } from '../types/scanner';
import {
  clampPoint,
  computeWarpDimensions,
  defaultFallbackQuad,
  fitTrimmedLine,
  intersectLines,
  isPlausibleDocumentQuad,
  type Line2D,
  maxQuadDelta,
  orderQuadPoints,
  quadArea,
  quadCornerAngles,
  reducePolygonToQuad,
} from './geometry';
import { MatScope, withMatScope } from './matScope';

// Minimal runtime interface for OpenCV.js used inside the Web Worker
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CvInstance = any;

export interface RawRgbaImage {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

export interface DocumentDetectionResult {
  quad: QuadPoints;
  detected: boolean;
  confidence: number;
}

function makeOddAtLeast(value: number, minOdd: number): number {
  const rounded = Math.max(minOdd, Math.round(value));
  return rounded % 2 === 0 ? rounded + 1 : rounded;
}

function computeMedian(data: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i++) {
    hist[data[i]]++;
  }
  const mid = data.length >> 1;
  let sum = 0;
  for (let v = 0; v < 256; v++) {
    sum += hist[v];
    if (sum >= mid) return v;
  }
  return 128;
}

function computeHighPercentile(data: Uint8Array, pct: number, floor: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i++) {
    hist[data[i]]++;
  }
  const target = Math.floor(data.length * pct);
  let sum = 0;
  for (let v = 0; v < 256; v++) {
    sum += hist[v];
    if (sum >= target) return Math.max(floor, v);
  }
  return Math.max(floor, 128);
}

function zeroMaskBorder(maskData: Uint8Array, w: number, h: number, borderPx = 2): void {
  const b = Math.min(borderPx, Math.floor(Math.min(w, h) / 4));
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    if (y < b || y >= h - b) {
      maskData.fill(0, rowOff, rowOff + w);
    } else {
      for (let x = 0; x < b; x++) {
        maskData[rowOff + x] = 0;
        maskData[rowOff + w - 1 - x] = 0;
      }
    }
  }
}

function sampleGrayBilinear(data: Uint8Array, w: number, h: number, px: number, py: number): number {
  const x = Math.min(w - 1, Math.max(0, Math.round(px)));
  const y = Math.min(h - 1, Math.max(0, Math.round(py)));
  return data[y * w + x];
}

function extractContourCandidates(
  cv: CvInstance,
  binaryMask: CvInstance,
  sw: number,
  sh: number,
  retrievalMode: number,
  outCandidates: QuadPoints[],
): void {
  const imageArea = sw * sh;
  const minContourArea = imageArea * 0.09;
  const epsilons = [0.015, 0.025, 0.038, 0.055, 0.075];

  withMatScope((scope) => {
    const contours = scope.track(new cv.MatVector());
    const hierarchy = scope.track(new cv.Mat());
    cv.findContours(
      binaryMask,
      contours,
      hierarchy,
      retrievalMode,
      cv.CHAIN_APPROX_SIMPLE,
    );

    const ranked: Array<{ index: number; area: number }> = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = scope.track(contours.get(i));
      const area = cv.contourArea(c);
      if (area >= minContourArea) {
        ranked.push({ index: i, area });
      }
    }

    ranked.sort((a, b) => b.area - a.area);
    const limit = Math.min(8, ranked.length);

    const hull = scope.track(new cv.Mat());
    const approx = scope.track(new cv.Mat());

    for (let rIdx = 0; rIdx < limit; rIdx++) {
      const contour = scope.track(contours.get(ranked[rIdx].index));
      cv.convexHull(contour, hull, false, true);
      const hullArea = cv.contourArea(hull);
      if (hullArea < minContourArea) continue;

      const peri = cv.arcLength(hull, true);
      if (peri < 20) continue;

      for (const eps of epsilons) {
        cv.approxPolyDP(hull, approx, eps * peri, true);
        const vertexCount = approx.rows as number;
        if (vertexCount < 4 || vertexCount > 10) continue;

        const pts: Point[] = [];
        for (let r = 0; r < vertexCount; r++) {
          pts.push({
            x: approx.data32S[r * 2] / sw,
            y: approx.data32S[r * 2 + 1] / sh,
          });
        }

        const candidate = vertexCount === 4 ? orderQuadPoints(pts) : reducePolygonToQuad(pts);
        if (!candidate) continue;
        if (!isPlausibleDocumentQuad(candidate, 0.10, 0.985)) continue;

        const duplicate = outCandidates.some((existing) => maxQuadDelta(existing, candidate) < 0.02);
        if (!duplicate) {
          outCandidates.push(candidate);
        }
        if (vertexCount === 4) break;
      }
    }
  });
}

function evaluateEdgeSupport(
  quad: QuadPoints,
  gradData: Uint8Array,
  sw: number,
  sh: number,
  gradP90: number,
): { edgeScore: number; minSideScore: number } {
  const stations = 20;
  const searchRadius = 3;
  let totalSideScore = 0;
  let minSideScore = 1;

  for (let side = 0; side < 4; side++) {
    const a = quad[side];
    const b = quad[(side + 1) % 4];
    const ax = a.x * sw;
    const ay = a.y * sh;
    const bx = b.x * sw;
    const by = b.y * sh;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 8) return { edgeScore: 0, minSideScore: 0 };

    const nx = -dy / len;
    const ny = dx / len;
    let sideSum = 0;

    for (let s = 0; s < stations; s++) {
      const t = 0.10 + (0.80 * s) / (stations - 1);
      const sx = ax + dx * t;
      const sy = ay + dy * t;
      let peak = 0;
      for (let d = -searchRadius; d <= searchRadius; d++) {
        const val = sampleGrayBilinear(gradData, sw, sh, sx + nx * d, sy + ny * d);
        if (val > peak) peak = val;
      }
      sideSum += Math.min(1, peak / gradP90);
    }

    const sideAvg = sideSum / stations;
    totalSideScore += sideAvg;
    if (sideAvg < minSideScore) minSideScore = sideAvg;
  }

  const meanSideScore = totalSideScore / 4;
  return {
    edgeScore: 0.65 * meanSideScore + 0.35 * minSideScore,
    minSideScore,
  };
}

function scoreQuadCandidate(
  quad: QuadPoints,
  gradData: Uint8Array,
  cleanGrayData: Uint8Array,
  sw: number,
  sh: number,
  gradP90: number,
): { totalScore: number; edgeScore: number } {
  const { edgeScore } = evaluateEdgeSupport(quad, gradData, sw, sh, gradP90);

  // Inside vs outside contrast along all 4 sides
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25 * sw;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25 * sh;
  const stepPx = Math.max(6, Math.round(Math.min(sw, sh) * 0.035));
  const contrastStations = 12;
  let diffSum = 0;
  let brighterInteriorCount = 0;
  let validPairs = 0;

  for (let side = 0; side < 4; side++) {
    const a = quad[side];
    const b = quad[(side + 1) % 4];
    const ax = a.x * sw;
    const ay = a.y * sh;
    const dx = (b.x - a.x) * sw;
    const dy = (b.y - a.y) * sh;
    const len = Math.hypot(dx, dy);
    if (len < 8) continue;

    let nx = -dy / len;
    let ny = dx / len;
    const midX = ax + dx * 0.5;
    const midY = ay + dy * 0.5;
    // Point normal inward toward quad center
    if ((cx - midX) * nx + (cy - midY) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }

    for (let s = 0; s < contrastStations; s++) {
      const t = 0.12 + (0.76 * s) / (contrastStations - 1);
      const px = ax + dx * t;
      const py = ay + dy * t;
      const ox = px - nx * stepPx;
      const oy = py - ny * stepPx;
      if (ox < 0 || ox >= sw || oy < 0 || oy >= sh) continue;

      const ix = px + nx * stepPx;
      const iy = py + ny * stepPx;
      const insideVal = sampleGrayBilinear(cleanGrayData, sw, sh, ix, iy);
      const outsideVal = sampleGrayBilinear(cleanGrayData, sw, sh, ox, oy);
      diffSum += Math.abs(insideVal - outsideVal);
      if (insideVal > outsideVal + 6) brighterInteriorCount++;
      validPairs++;
    }
  }

  const meanDiff = validPairs > 0 ? diffSum / validPairs : 0;
  const brightBonus = validPairs > 0 && brighterInteriorCount / validPairs >= 0.5 ? 0.12 : 0;
  const contrastScore = Math.min(1, meanDiff / 70 + brightBonus);

  // Corner angle regularity
  const angles = quadCornerAngles(quad);
  const avgAngleDev =
    angles.reduce((acc, ang) => acc + Math.abs(ang - 90), 0) / 4;
  const angleScore = Math.max(0, Math.min(1, 1 - avgAngleDev / 45));

  // Area preference: favor real documents (0.20..0.88), penalize latching onto outer frame (>0.94)
  const area = quadArea(quad);
  let areaScore = 1;
  if (area < 0.20) {
    areaScore = Math.max(0.25, area / 0.20);
  } else if (area > 0.90) {
    areaScore = Math.max(0.2, 1 - (area - 0.90) / 0.10);
  }

  const totalScore =
    0.50 * edgeScore +
    0.20 * contrastScore +
    0.15 * angleScore +
    0.15 * areaScore;

  return { totalScore, edgeScore };
}

function refineQuadEdges(
  quad: QuadPoints,
  origEdgeScore: number,
  gradData: Uint8Array,
  sw: number,
  sh: number,
  gradP90: number,
): QuadPoints {
  const stations = 24;
  const searchRadius = 9;
  const minGrad = Math.max(20, gradP90 * 0.30);
  const lines: Line2D[] = [];

  for (let side = 0; side < 4; side++) {
    const a = quad[side];
    const b = quad[(side + 1) % 4];
    const ax = a.x * sw;
    const ay = a.y * sh;
    const bx = b.x * sw;
    const by = b.y * sh;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 12) return quad;

    const nx = -dy / len;
    const ny = dx / len;
    const edgePts: Point[] = [];

    for (let s = 0; s < stations; s++) {
      const t = 0.12 + (0.76 * s) / (stations - 1);
      const sx = ax + dx * t;
      const sy = ay + dy * t;
      let bestPeak = 0;
      let bestD = 0;
      for (let d = -searchRadius; d <= searchRadius; d++) {
        const val = sampleGrayBilinear(gradData, sw, sh, sx + nx * d, sy + ny * d);
        if (val > bestPeak) {
          bestPeak = val;
          bestD = d;
        }
      }
      if (bestPeak >= minGrad) {
        edgePts.push({
          x: sx + nx * bestD,
          y: sy + ny * bestD,
        });
      }
    }

    let fitted: Line2D | null = null;
    if (edgePts.length >= 10) {
      fitted = fitTrimmedLine(edgePts);
    }
    if (!fitted) {
      const fallbackA = -dy / len;
      const fallbackB = dx / len;
      fitted = {
        a: fallbackA,
        b: fallbackB,
        c: -(fallbackA * ax + fallbackB * ay),
      };
    }
    lines.push(fitted);
  }

  // Intersect adjacent lines: TL = top ∩ left, TR = top ∩ right, BR = bottom ∩ right, BL = bottom ∩ left
  const tl = intersectLines(lines[0], lines[3]);
  const tr = intersectLines(lines[0], lines[1]);
  const br = intersectLines(lines[2], lines[1]);
  const bl = intersectLines(lines[2], lines[3]);
  if (!tl || !tr || !br || !bl) return quad;

  const refined = orderQuadPoints([
    clampPoint({ x: tl.x / sw, y: tl.y / sh }),
    clampPoint({ x: tr.x / sw, y: tr.y / sh }),
    clampPoint({ x: br.x / sw, y: br.y / sh }),
    clampPoint({ x: bl.x / sw, y: bl.y / sh }),
  ]);

  if (!isPlausibleDocumentQuad(refined, 0.10, 0.985)) {
    return quad;
  }
  if (maxQuadDelta(quad, refined) > 0.06) {
    return quad;
  }

  const { edgeScore: refinedEdgeScore } = evaluateEdgeSupport(
    refined,
    gradData,
    sw,
    sh,
    gradP90,
  );
  return refinedEdgeScore >= origEdgeScore * 0.98 ? refined : quad;
}

/**
 * Multi-strategy scored document detector with morphological text erasure,
 * HSV paper-likelihood segmentation, convex polygon reduction, and edge-snapped line refinement.
 */
export function detectDocumentQuad(
  cv: CvInstance,
  rgbaData: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  targetLongSide = 512,
): DocumentDetectionResult {
  if (width < 16 || height < 16) {
    return { quad: defaultFallbackQuad(), detected: false, confidence: 0 };
  }

  return withMatScope((scope) => {
    const srcRgba = scope.track(new cv.Mat(height, width, cv.CV_8UC4));
    srcRgba.data.set(rgbaData);

    const scale = Math.min(1, targetLongSide / Math.max(width, height));
    const sw = Math.max(16, Math.round(width * scale));
    const sh = Math.max(16, Math.round(height * scale));

    const resized = scope.track(new cv.Mat());
    if (scale < 1) {
      cv.resize(srcRgba, resized, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    } else {
      srcRgba.copyTo(resized);
    }

    const rgb = scope.track(new cv.Mat());
    cv.cvtColor(resized, rgb, cv.COLOR_RGBA2RGB);

    const gray = scope.track(new cv.Mat());
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);

    // Gradient magnitude map for candidate scoring and edge-snap refinement
    const gradBlur = scope.track(new cv.Mat());
    cv.GaussianBlur(gray, gradBlur, new cv.Size(3, 3), 0);
    const sobelX = scope.track(new cv.Mat());
    const sobelY = scope.track(new cv.Mat());
    cv.Sobel(gradBlur, sobelX, cv.CV_16S, 1, 0, 3, 1, 0, cv.BORDER_DEFAULT);
    cv.Sobel(gradBlur, sobelY, cv.CV_16S, 0, 1, 3, 1, 0, cv.BORDER_DEFAULT);
    const absX = scope.track(new cv.Mat());
    const absY = scope.track(new cv.Mat());
    cv.convertScaleAbs(sobelX, absX);
    cv.convertScaleAbs(sobelY, absY);
    const gradMag = scope.track(new cv.Mat());
    cv.addWeighted(absX, 0.5, absY, 0.5, 0, gradMag);

    const gradDataCopy = new Uint8Array(gradMag.data as Uint8Array);
    const gradP90 = computeHighPercentile(gradDataCopy, 0.90, 25);

    // Morphological closing erases dark text/lines inside paper while preserving outer paper edge
    const kCloseSize = makeOddAtLeast(sw * 0.024, 9);
    const closeKernel = scope.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(kCloseSize, kCloseSize)),
    );
    const cleanRgb = scope.track(new cv.Mat());
    const iterations = targetLongSide >= 400 ? 2 : 1;
    cv.morphologyEx(
      rgb,
      cleanRgb,
      cv.MORPH_CLOSE,
      closeKernel,
      new cv.Point(-1, -1),
      iterations,
    );

    const cleanGray = scope.track(new cv.Mat());
    cv.cvtColor(cleanRgb, cleanGray, cv.COLOR_RGB2GRAY);
    const cleanGrayCopy = new Uint8Array(cleanGray.data as Uint8Array);

    const candidates: QuadPoints[] = [];

    // Strategy A: Text-erased multi-channel Auto-Canny + sensitive low-contrast Canny
    {
      const rgbChannels = scope.track(new cv.MatVector());
      cv.split(cleanRgb, rgbChannels);

      const combinedEdges = scope.track(new cv.Mat.zeros(sh, sw, cv.CV_8UC1));
      const chanBlur = scope.track(new cv.Mat());
      const chanEdge = scope.track(new cv.Mat());

      const planes: CvInstance[] = [cleanGray];
      for (let c = 0; c < 3; c++) {
        planes.push(scope.track(rgbChannels.get(c)));
      }

      for (const plane of planes) {
        cv.GaussianBlur(plane, chanBlur, new cv.Size(5, 5), 0);
        const med = computeMedian(plane.data as Uint8Array);
        const lower = Math.max(12, Math.round(0.42 * med));
        const upper = Math.min(210, Math.max(lower + 25, Math.round(1.25 * med)));
        cv.Canny(chanBlur, chanEdge, lower, upper);
        cv.max(combinedEdges, chanEdge, combinedEdges);
      }

      // Extra low-threshold Canny on text-erased gray catches white paper on light wooden desks
      cv.GaussianBlur(cleanGray, chanBlur, new cv.Size(5, 5), 0);
      cv.Canny(chanBlur, chanEdge, 16, 48);
      cv.max(combinedEdges, chanEdge, combinedEdges);

      const dilateKernel = scope.track(
        cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)),
      );
      const dilated = scope.track(new cv.Mat());
      cv.dilate(combinedEdges, dilated, dilateKernel, new cv.Point(-1, -1), 2);

      const edgeCloseKernel = scope.track(
        cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)),
      );
      const edgeClosed = scope.track(new cv.Mat());
      cv.morphologyEx(dilated, edgeClosed, cv.MORPH_CLOSE, edgeCloseKernel);

      extractContourCandidates(cv, edgeClosed, sw, sh, cv.RETR_LIST, candidates);
    }

    // Strategy B: HSV Paper-Likelihood (V - 0.55*S) + Otsu & Adaptive Thresholding
    {
      const hsv = scope.track(new cv.Mat());
      cv.cvtColor(cleanRgb, hsv, cv.COLOR_RGB2HSV);
      const hsvChans = scope.track(new cv.MatVector());
      cv.split(hsv, hsvChans);
      const sChan = scope.track(hsvChans.get(1));
      const vChan = scope.track(hsvChans.get(2));

      const paperMap = scope.track(new cv.Mat(sh, sw, cv.CV_8UC1));
      const sData = sChan.data as Uint8Array;
      const vData = vChan.data as Uint8Array;
      const pData = paperMap.data as Uint8Array;
      for (let i = 0; i < pData.length; i++) {
        const val = vData[i] - Math.round(0.55 * sData[i]);
        pData[i] = val > 0 ? val : 0;
      }

      const maskCloseK = scope.track(
        cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)),
      );
      const maskOpenK = scope.track(
        cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)),
      );

      const binMask = scope.track(new cv.Mat());
      const closedMask = scope.track(new cv.Mat());
      const cleanMask = scope.track(new cv.Mat());

      const processBinaryMask = () => {
        cv.morphologyEx(binMask, closedMask, cv.MORPH_CLOSE, maskCloseK);
        cv.morphologyEx(closedMask, cleanMask, cv.MORPH_OPEN, maskOpenK);
        zeroMaskBorder(cleanMask.data as Uint8Array, sw, sh, 2);
        extractContourCandidates(cv, cleanMask, sw, sh, cv.RETR_EXTERNAL, candidates);
      };

      // B1: Otsu on HSV paper-likelihood map (separates white sheet from warm beige wood desk)
      cv.threshold(paperMap, binMask, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      processBinaryMask();

      // B2: Otsu on clean grayscale
      cv.threshold(cleanGray, binMask, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      processBinaryMask();

      // B3: Adaptive threshold handles uneven directional desk shadows
      const blockSize = makeOddAtLeast(sw * 0.08, 25);
      cv.adaptiveThreshold(
        cleanGray,
        binMask,
        255,
        cv.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv.THRESH_BINARY,
        blockSize,
        -4,
      );
      processBinaryMask();
    }

    // Strategy C: Direct blurred grayscale Canny (catches dark documents on bright surfaces)
    {
      const gBlur = scope.track(new cv.Mat());
      cv.GaussianBlur(gray, gBlur, new cv.Size(5, 5), 0);
      const gEdges = scope.track(new cv.Mat());
      cv.Canny(gBlur, gEdges, 30, 100);
      const dK = scope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
      const gDilated = scope.track(new cv.Mat());
      cv.dilate(gEdges, gDilated, dK);
      extractContourCandidates(cv, gDilated, sw, sh, cv.RETR_EXTERNAL, candidates);
    }

    if (candidates.length === 0) {
      return { quad: defaultFallbackQuad(), detected: false, confidence: 0 };
    }

    let bestScore = -1;
    let bestEdgeScore = 0;
    let bestQuad: QuadPoints | null = null;

    for (const cand of candidates) {
      const { totalScore, edgeScore } = scoreQuadCandidate(
        cand,
        gradDataCopy,
        cleanGrayCopy,
        sw,
        sh,
        gradP90,
      );
      if (totalScore > bestScore) {
        bestScore = totalScore;
        bestEdgeScore = edgeScore;
        bestQuad = cand;
      }
    }

    if (!bestQuad || bestScore < 0.34) {
      return { quad: defaultFallbackQuad(), detected: false, confidence: 0 };
    }

    const finalQuad =
      targetLongSide >= 400
        ? refineQuadEdges(bestQuad, bestEdgeScore, gradDataCopy, sw, sh, gradP90)
        : bestQuad;

    return {
      quad: finalQuad,
      detected: true,
      confidence: Number(bestScore.toFixed(3)),
    };
  });
}

/**
 * Warps an RGBA source Mat using normalized QuadPoints and applies clockwise rotation.
 * Returns a NEW RGBA cv.Mat (caller owns and must delete it).
 */
export function warpPerspectiveMat(
  cv: CvInstance,
  srcRgba: CvInstance,
  quad: QuadPoints,
  rotationDegrees: RotationDegrees,
  maxLongSide = 2048,
): CvInstance {
  const srcW = srcRgba.cols as number;
  const srcH = srcRgba.rows as number;
  const ordered = orderQuadPoints(quad);
  const { width: dstW, height: dstH } = computeWarpDimensions(
    ordered,
    srcW,
    srcH,
    maxLongSide,
  );

  return withMatScope((scope) => {
    const srcTri = scope.track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [
        ordered[0].x * srcW,
        ordered[0].y * srcH,
        ordered[1].x * srcW,
        ordered[1].y * srcH,
        ordered[2].x * srcW,
        ordered[2].y * srcH,
        ordered[3].x * srcW,
        ordered[3].y * srcH,
      ]),
    );
    const dstTri = scope.track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [
        0,
        0,
        dstW,
        0,
        dstW,
        dstH,
        0,
        dstH,
      ]),
    );

    const transform = scope.track(cv.getPerspectiveTransform(srcTri, dstTri));
    const warped = scope.track(new cv.Mat());
    cv.warpPerspective(
      srcRgba,
      warped,
      transform,
      new cv.Size(dstW, dstH),
      cv.INTER_CUBIC,
      cv.BORDER_REPLICATE,
      new cv.Scalar(),
    );

    const out = new cv.Mat();
    if (rotationDegrees === 90) {
      cv.rotate(warped, out, cv.ROTATE_90_CLOCKWISE);
    } else if (rotationDegrees === 180) {
      cv.rotate(warped, out, cv.ROTATE_180);
    } else if (rotationDegrees === 270) {
      cv.rotate(warped, out, cv.ROTATE_90_COUNTERCLOCKWISE);
    } else {
      warped.copyTo(out);
    }
    return out;
  });
}

function computePercentileBounds(
  grayData: Uint8Array,
  lowPct: number,
  highPct: number,
): { blackPoint: number; whitePoint: number } {
  const hist = new Uint32Array(256);
  const total = grayData.length;
  for (let i = 0; i < total; i++) {
    hist[grayData[i]]++;
  }

  const lowTarget = Math.floor(total * lowPct);
  const highTarget = Math.floor(total * highPct);

  let cumulative = 0;
  let blackPoint = 0;
  let whitePoint = 240;
  let foundLow = false;

  for (let v = 0; v < 256; v++) {
    cumulative += hist[v];
    if (!foundLow && cumulative >= lowTarget) {
      blackPoint = v;
      foundLow = true;
    }
    if (cumulative >= highTarget) {
      whitePoint = v;
      break;
    }
  }

  blackPoint = Math.min(80, Math.max(0, blackPoint));
  whitePoint = Math.min(248, Math.max(blackPoint + 60, whitePoint));
  return { blackPoint, whitePoint };
}

function buildMagicToneLut(blackPoint: number, whitePoint: number): Uint8Array {
  const lut = new Uint8Array(256);
  const span = Math.max(1, whitePoint - blackPoint);
  for (let v = 0; v < 256; v++) {
    if (v <= blackPoint) {
      lut[v] = 0;
      continue;
    }
    if (v >= whitePoint) {
      lut[v] = 255;
      continue;
    }
    const t = (v - blackPoint) / span;
    const s = t < 0.55
      ? Math.pow(t / 0.55, 1.18) * 0.55
      : 1 - Math.pow((1 - t) / 0.45, 1.25) * 0.45;
    lut[v] = Math.min(255, Math.max(0, Math.round(s * 255)));
  }
  return lut;
}

function buildBwToneLut(blackPoint: number, whitePoint: number): Uint8Array {
  const lut = new Uint8Array(256);
  const mid = blackPoint + (whitePoint - blackPoint) * 0.62;
  const steepness = 0.14;
  for (let v = 0; v < 256; v++) {
    if (v >= whitePoint - 8) {
      lut[v] = 255;
    } else if (v <= blackPoint + 12) {
      lut[v] = 0;
    } else {
      const sig = 1 / (1 + Math.exp(-steepness * (v - mid)));
      lut[v] = Math.min(255, Math.max(0, Math.round(sig * 255)));
    }
  }
  return lut;
}

function computeIlluminationDivision(
  cv: CvInstance,
  scope: MatScope,
  rgbMat: CvInstance,
): CvInstance {
  const w = rgbMat.cols as number;
  const h = rgbMat.rows as number;
  const smallW = Math.max(48, Math.round(w / 4));
  const smallH = Math.max(48, Math.round(h / 4));

  const small = scope.track(new cv.Mat());
  cv.resize(rgbMat, small, new cv.Size(smallW, smallH), 0, 0, cv.INTER_AREA);

  const kMorph = makeOddAtLeast(smallW * 0.03, 5);
  const morphKernel = scope.track(
    cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(kMorph, kMorph)),
  );
  const bgClosed = scope.track(new cv.Mat());
  cv.morphologyEx(small, bgClosed, cv.MORPH_CLOSE, morphKernel);

  const kBlur = makeOddAtLeast(smallW * 0.055, 11);
  const bgBlurred = scope.track(new cv.Mat());
  cv.GaussianBlur(bgClosed, bgBlurred, new cv.Size(kBlur, kBlur), 0);

  const bgFull = scope.track(new cv.Mat());
  cv.resize(bgBlurred, bgFull, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);

  const minOne = scope.track(new cv.Mat(h, w, rgbMat.type(), new cv.Scalar(1, 1, 1)));
  const bgSafe = scope.track(new cv.Mat());
  cv.max(bgFull, minOne, bgSafe);

  const norm = scope.track(new cv.Mat());
  cv.divide(rgbMat, bgSafe, norm, 255, cv.CV_8U);
  return norm;
}

/**
 * Applies the selected document scan filter to a warped RGBA Mat.
 * Returns a NEW RGBA cv.Mat (caller owns and must delete it).
 */
export function applyFilterMat(
  cv: CvInstance,
  warpedRgba: CvInstance,
  filterType: FilterType,
): CvInstance {
  if (filterType === 'original') {
    const copy = new cv.Mat();
    warpedRgba.copyTo(copy);
    return copy;
  }

  return withMatScope((scope) => {
    const rgb = scope.track(new cv.Mat());
    cv.cvtColor(warpedRgba, rgb, cv.COLOR_RGBA2RGB);

    const norm = computeIlluminationDivision(cv, scope, rgb);

    if (filterType === 'grayscale') {
      const origGray = scope.track(new cv.Mat());
      const normGray = scope.track(new cv.Mat());
      cv.cvtColor(rgb, origGray, cv.COLOR_RGB2GRAY);
      cv.cvtColor(norm, normGray, cv.COLOR_RGB2GRAY);

      const blended = scope.track(new cv.Mat());
      cv.addWeighted(normGray, 0.65, origGray, 0.35, 0, blended);

      const outRgba = new cv.Mat();
      cv.cvtColor(blended, outRgba, cv.COLOR_GRAY2RGBA);
      return outRgba;
    }

    const normGray = scope.track(new cv.Mat());
    cv.cvtColor(norm, normGray, cv.COLOR_RGB2GRAY);
    const { blackPoint, whitePoint } = computePercentileBounds(
      normGray.data as Uint8Array,
      0.02,
      0.93,
    );

    if (filterType === 'bw') {
      const bwLutArr = buildBwToneLut(blackPoint, whitePoint);
      const bwLut = scope.track(cv.matFromArray(1, 256, cv.CV_8U, bwLutArr));
      const bwGray = scope.track(new cv.Mat());
      cv.LUT(normGray, bwLut, bwGray);

      const outRgba = new cv.Mat();
      cv.cvtColor(bwGray, outRgba, cv.COLOR_GRAY2RGBA);
      return outRgba;
    }

    const magicLutArr = buildMagicToneLut(blackPoint, whitePoint);
    const magicLut = scope.track(cv.matFromArray(1, 256, cv.CV_8U, magicLutArr));
    const stretched = scope.track(new cv.Mat());
    cv.LUT(norm, magicLut, stretched);

    const hsv = scope.track(new cv.Mat());
    cv.cvtColor(stretched, hsv, cv.COLOR_RGB2HSV);
    const channels = scope.track(new cv.MatVector());
    cv.split(hsv, channels);
    const sChan = scope.track(channels.get(1));
    const satArr = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      satArr[i] = Math.min(255, Math.round(i * 1.14));
    }
    const satLut = scope.track(cv.matFromArray(1, 256, cv.CV_8U, satArr));
    const sBoosted = scope.track(new cv.Mat());
    cv.LUT(sChan, satLut, sBoosted);
    channels.set(1, sBoosted);
    cv.merge(channels, hsv);

    const boostedRgb = scope.track(new cv.Mat());
    cv.cvtColor(hsv, boostedRgb, cv.COLOR_HSV2RGB);

    const blurred = scope.track(new cv.Mat());
    cv.GaussianBlur(boostedRgb, blurred, new cv.Size(0, 0), 1.1);
    const sharpened = scope.track(new cv.Mat());
    cv.addWeighted(boostedRgb, 1.32, blurred, -0.32, 0, sharpened);

    const outRgba = new cv.Mat();
    cv.cvtColor(sharpened, outRgba, cv.COLOR_RGB2RGBA);
    return outRgba;
  });
}

export function matToRgbaTransfer(
  cv: CvInstance,
  rgbaMat: CvInstance,
  maxLongSide?: number,
): RawRgbaImage {
  return withMatScope((scope) => {
    let targetMat = rgbaMat;
    if (maxLongSide && Math.max(rgbaMat.cols, rgbaMat.rows) > maxLongSide) {
      const scale = maxLongSide / Math.max(rgbaMat.cols, rgbaMat.rows);
      const nw = Math.max(1, Math.round(rgbaMat.cols * scale));
      const nh = Math.max(1, Math.round(rgbaMat.rows * scale));
      const resized = scope.track(new cv.Mat());
      cv.resize(rgbaMat, resized, new cv.Size(nw, nh), 0, 0, cv.INTER_AREA);
      targetMat = resized;
    }

    const width = targetMat.cols as number;
    const height = targetMat.rows as number;
    const srcBytes = targetMat.data as Uint8Array;
    const buffer = new ArrayBuffer(srcBytes.byteLength);
    const copy = new Uint8ClampedArray(buffer);
    copy.set(srcBytes);
    return { data: copy, width, height };
  });
}
