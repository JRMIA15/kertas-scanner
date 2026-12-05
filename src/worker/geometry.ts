import type { Point, QuadPoints, RotationDegrees } from '../types/scanner';

export interface Line2D {
  a: number;
  b: number;
  c: number;
}

export function clampPoint(point: Point): Point {
  const x = Number.isFinite(point.x) ? Math.min(1, Math.max(0, point.x)) : 0;
  const y = Number.isFinite(point.y) ? Math.min(1, Math.max(0, point.y)) : 0;
  return { x, y };
}

export function clampQuadPoints(quad: readonly Point[]): QuadPoints {
  if (quad.length !== 4) {
    return defaultFallbackQuad();
  }
  return [
    clampPoint(quad[0]),
    clampPoint(quad[1]),
    clampPoint(quad[2]),
    clampPoint(quad[3]),
  ];
}

export function defaultFallbackQuad(margin = 0.08): QuadPoints {
  const m = Math.min(0.4, Math.max(0, margin));
  return [
    { x: m, y: m },
    { x: 1 - m, y: m },
    { x: 1 - m, y: 1 - m },
    { x: m, y: 1 - m },
  ];
}

export function fullFrameQuad(): QuadPoints {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
}

/**
 * Normalizes any 4 points into clockwise order [TL, TR, BR, BL] clamped to [0, 1].
 */
export function orderQuadPoints(points: readonly Point[]): QuadPoints {
  if (points.length !== 4) {
    return defaultFallbackQuad();
  }
  const clamped = points.map(clampPoint);

  const cx = clamped.reduce((acc, p) => acc + p.x, 0) / 4;
  const cy = clamped.reduce((acc, p) => acc + p.y, 0) / 4;

  const clockwise = [...clamped].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  // Rotate cyclic array so index 0 is top-left (smallest x + y)
  let tlIndex = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const sum = clockwise[i].x + clockwise[i].y;
    if (sum < minSum) {
      minSum = sum;
      tlIndex = i;
    }
  }

  return [
    clockwise[tlIndex],
    clockwise[(tlIndex + 1) % 4],
    clockwise[(tlIndex + 2) % 4],
    clockwise[(tlIndex + 3) % 4],
  ];
}

export function quadArea(quad: QuadPoints): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const curr = quad[i];
    const next = quad[(i + 1) % 4];
    sum += curr.x * next.y - next.x * curr.y;
  }
  return Math.abs(sum) / 2;
}

export function isValidDocumentQuad(points: readonly Point[], minArea = 0.15): boolean {
  if (points.length !== 4) return false;
  const quad = orderQuadPoints(points);

  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const currentSign = cross > 0 ? 1 : -1;
    if (sign === 0) {
      sign = currentSign;
    } else if (sign !== currentSign) {
      return false;
    }
  }

  return quadArea(quad) >= minArea;
}

export function quadCornerAngles(quad: QuadPoints): [number, number, number, number] {
  const angles: number[] = [];
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4];
    const curr = quad[i];
    const next = quad[(i + 1) % 4];
    const ux = prev.x - curr.x;
    const uy = prev.y - curr.y;
    const vx = next.x - curr.x;
    const vy = next.y - curr.y;
    const denom = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (denom < 1e-8) {
      angles.push(0);
      continue;
    }
    const cosTheta = Math.min(1, Math.max(-1, (ux * vx + uy * vy) / denom));
    angles.push((Math.acos(cosTheta) * 180) / Math.PI);
  }
  return [angles[0], angles[1], angles[2], angles[3]];
}

export function isPlausibleDocumentQuad(
  points: readonly Point[],
  minArea = 0.10,
  maxArea = 0.985,
): boolean {
  if (!isValidDocumentQuad(points, minArea)) return false;
  const quad = orderQuadPoints(points);
  const area = quadArea(quad);
  if (area > maxArea) return false;

  const angles = quadCornerAngles(quad);
  for (const ang of angles) {
    if (ang < 42 || ang > 138) return false;
  }

  const top = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
  const right = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);
  const bottom = Math.hypot(quad[3].x - quad[2].x, quad[3].y - quad[2].y);
  const left = Math.hypot(quad[0].x - quad[3].x, quad[0].y - quad[3].y);

  const horizRatio = Math.min(top, bottom) / Math.max(1e-6, Math.max(top, bottom));
  const vertRatio = Math.min(left, right) / Math.max(1e-6, Math.max(left, right));

  return horizRatio >= 0.28 && vertRatio >= 0.28;
}

function lineThroughPoints(p1: Point, p2: Point): Line2D | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-8) return null;
  const a = -dy / len;
  const b = dx / len;
  const c = -(a * p1.x + b * p1.y);
  return { a, b, c };
}

export function intersectLines(l1: Line2D, l2: Line2D): Point | null {
  const det = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(det) < 1e-6) return null;
  return {
    x: (l1.b * l2.c - l2.b * l1.c) / det,
    y: (l2.a * l1.c - l1.a * l2.c) / det,
  };
}

function triangleArea(a: Point, b: Point, c: Point): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
}

/**
 * Reduces a 4..12-vertex convex polygon (e.g. a slightly notched or thumb-occluded paper hull)
 * down to 4 clean document corners by merging/collapsing the shortest chamfered edges.
 */
export function reducePolygonToQuad(points: readonly Point[]): QuadPoints | null {
  if (points.length < 4 || points.length > 12) return null;
  if (points.length === 4) {
    return orderQuadPoints(points);
  }

  // Ensure consistent cyclic order around centroid
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const pts = [...points]
    .map(clampPoint)
    .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));

  while (pts.length > 4) {
    const n = pts.length;
    let shortestIdx = 0;
    let shortestLen = Infinity;
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const len = Math.hypot(pts[next].x - pts[i].x, pts[next].y - pts[i].y);
      if (len < shortestLen) {
        shortestLen = len;
        shortestIdx = i;
      }
    }

    const prevIdx = (shortestIdx - 1 + n) % n;
    const nextIdx = (shortestIdx + 1) % n;
    const next2Idx = (shortestIdx + 2) % n;

    const l1 = lineThroughPoints(pts[prevIdx], pts[shortestIdx]);
    const l2 = lineThroughPoints(pts[nextIdx], pts[next2Idx]);
    const inter = l1 && l2 ? intersectLines(l1, l2) : null;

    if (
      inter &&
      inter.x >= -0.15 &&
      inter.x <= 1.15 &&
      inter.y >= -0.15 &&
      inter.y <= 1.15
    ) {
      const merged = clampPoint(inter);
      if (nextIdx > shortestIdx) {
        pts.splice(shortestIdx, 2, merged);
      } else {
        // Wraps around end -> 0
        pts.splice(shortestIdx, 1, merged);
        pts.splice(0, 1);
      }
    } else {
      // Nearly parallel adjacent edges: drop the endpoint with smaller triangle contribution
      const areaA = triangleArea(pts[prevIdx], pts[shortestIdx], pts[nextIdx]);
      const areaB = triangleArea(pts[shortestIdx], pts[nextIdx], pts[next2Idx]);
      pts.splice(areaA <= areaB ? shortestIdx : nextIdx, 1);
    }
  }

  return orderQuadPoints(pts);
}

function fitTlsLine(points: readonly Point[]): Line2D | null {
  if (points.length < 2) return null;
  const n = points.length;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= n;
  my /= n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx + syy < 1e-8) return null;
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const a = -Math.sin(theta);
  const b = Math.cos(theta);
  const c = -(a * mx + b * my);
  return { a, b, c };
}

/**
 * Fits a normalized line ax + by + c = 0 (a^2 + b^2 = 1) using PCA total least squares
 * with 1 outlier-trimming pass so shadows or text strokes near edges cannot skew the line.
 */
export function fitTrimmedLine(points: readonly Point[]): Line2D | null {
  const initial = fitTlsLine(points);
  if (!initial || points.length < 4) return initial;

  const dists = points.map((p) => Math.abs(initial.a * p.x + initial.b * p.y + initial.c));
  const sorted = [...dists].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)];
  const threshold = Math.max(2.5, 1.5 * median);

  const inliers = points.filter((_, idx) => dists[idx] <= threshold);
  if (inliers.length < 3) return initial;
  return fitTlsLine(inliers) ?? initial;
}

export function maxQuadDelta(a: QuadPoints, b: QuadPoints): number {
  let maxDist = 0;
  for (let i = 0; i < 4; i++) {
    const dist = Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
    if (dist > maxDist) maxDist = dist;
  }
  return maxDist;
}

export function smoothQuad(
  prev: QuadPoints,
  next: QuadPoints,
  alpha = 0.35,
  snapThreshold = 0.08,
): QuadPoints {
  if (maxQuadDelta(prev, next) >= snapThreshold) {
    return next;
  }
  return [
    clampPoint({
      x: prev[0].x * (1 - alpha) + next[0].x * alpha,
      y: prev[0].y * (1 - alpha) + next[0].y * alpha,
    }),
    clampPoint({
      x: prev[1].x * (1 - alpha) + next[1].x * alpha,
      y: prev[1].y * (1 - alpha) + next[1].y * alpha,
    }),
    clampPoint({
      x: prev[2].x * (1 - alpha) + next[2].x * alpha,
      y: prev[2].y * (1 - alpha) + next[2].y * alpha,
    }),
    clampPoint({
      x: prev[3].x * (1 - alpha) + next[3].x * alpha,
      y: prev[3].y * (1 - alpha) + next[3].y * alpha,
    }),
  ];
}

export function computeFittedBox(
  containerW: number,
  containerH: number,
  mediaW: number,
  mediaH: number,
): { width: number; height: number } {
  if (containerW <= 0 || containerH <= 0 || mediaW <= 0 || mediaH <= 0) {
    return {
      width: Math.max(1, Math.round(containerW)),
      height: Math.max(1, Math.round(containerH)),
    };
  }
  const scale = Math.min(containerW / mediaW, containerH / mediaH);
  return {
    width: Math.max(1, Math.round(mediaW * scale)),
    height: Math.max(1, Math.round(mediaH * scale)),
  };
}

export function rotateQuadClockwise(quad: QuadPoints): QuadPoints {
  const rotated = quad.map((p) => ({
    x: 1 - p.y,
    y: p.x,
  }));
  return orderQuadPoints(rotated);
}

export function rotateQuadCounterClockwise(quad: QuadPoints, steps = 1): QuadPoints {
  let current = orderQuadPoints(quad);
  const n = ((steps % 4) + 4) % 4;
  for (let i = 0; i < n; i++) {
    current = orderQuadPoints(
      current.map((p) => ({
        x: p.y,
        y: 1 - p.x,
      })),
    );
  }
  return current;
}

export function computeWarpDimensions(
  quad: QuadPoints,
  srcWidth: number,
  srcHeight: number,
  maxLongSide = 2048,
): { width: number; height: number } {
  const ordered = orderQuadPoints(quad);
  const [tl, tr, br, bl] = ordered.map((p) => ({
    x: p.x * srcWidth,
    y: p.y * srcHeight,
  }));

  const topWidth = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomWidth = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftHeight = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightHeight = Math.hypot(br.x - tr.x, br.y - tr.y);

  let width = Math.max(1, Math.round(Math.max(topWidth, bottomWidth)));
  let height = Math.max(1, Math.round(Math.max(leftHeight, rightHeight)));

  const longSide = Math.max(width, height);
  if (longSide > maxLongSide) {
    const scale = maxLongSide / longSide;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  return { width, height };
}

export function nextRotation(current: RotationDegrees): RotationDegrees {
  return (((current + 90) % 360) as RotationDegrees);
}
