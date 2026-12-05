import { describe, expect, it } from 'vitest';
import {
  clampQuadPoints,
  computeFittedBox,
  computeWarpDimensions,
  defaultFallbackQuad,
  fitTrimmedLine,
  intersectLines,
  isPlausibleDocumentQuad,
  isValidDocumentQuad,
  maxQuadDelta,
  nextRotation,
  orderQuadPoints,
  quadArea,
  reducePolygonToQuad,
  rotateQuadClockwise,
  rotateQuadCounterClockwise,
  smoothQuad,
} from '../geometry';

describe('geometry helpers', () => {
  it('clamps out-of-range coordinates into [0, 1]', () => {
    const clamped = clampQuadPoints([
      { x: -0.2, y: 1.4 },
      { x: 0.5, y: 0.5 },
      { x: NaN, y: 0.9 },
      { x: 1.2, y: -0.1 },
    ]);
    expect(clamped).toEqual([
      { x: 0, y: 1 },
      { x: 0.5, y: 0.5 },
      { x: 0, y: 0.9 },
      { x: 1, y: 0 },
    ]);
  });

  it('orders shuffled/crossed points into clockwise [TL, TR, BR, BL]', () => {
    const shuffled = [
      { x: 0.9, y: 0.85 }, // BR
      { x: 0.1, y: 0.15 }, // TL
      { x: 0.15, y: 0.9 }, // BL
      { x: 0.85, y: 0.1 }, // TR
    ];
    const ordered = orderQuadPoints(shuffled);
    expect(ordered[0]).toEqual({ x: 0.1, y: 0.15 });
    expect(ordered[1]).toEqual({ x: 0.85, y: 0.1 });
    expect(ordered[2]).toEqual({ x: 0.9, y: 0.85 });
    expect(ordered[3]).toEqual({ x: 0.15, y: 0.9 });
  });

  it('rejects small or concave quads and accepts valid convex document quads', () => {
    expect(isValidDocumentQuad(defaultFallbackQuad())).toBe(true);
    expect(
      isValidDocumentQuad([
        { x: 0.4, y: 0.4 },
        { x: 0.5, y: 0.4 },
        { x: 0.5, y: 0.5 },
        { x: 0.4, y: 0.5 },
      ]),
    ).toBe(false);
    expect(
      isValidDocumentQuad([
        { x: 0.1, y: 0.1 },
        { x: 0.9, y: 0.1 },
        { x: 0.45, y: 0.45 },
        { x: 0.2, y: 0.9 },
      ]),
    ).toBe(false);
  });

  it('filters implausible document quads (sharp slivers, extreme full-frame noise) while allowing skewed paper', () => {
    // Valid skewed perspective sheet
    expect(
      isPlausibleDocumentQuad([
        { x: 0.18, y: 0.12 },
        { x: 0.82, y: 0.15 },
        { x: 0.90, y: 0.88 },
        { x: 0.10, y: 0.85 },
      ]),
    ).toBe(true);

    // Sharp wedge angle < 42 deg
    expect(
      isPlausibleDocumentQuad([
        { x: 0.1, y: 0.1 },
        { x: 0.9, y: 0.1 },
        { x: 0.15, y: 0.35 },
        { x: 0.1, y: 0.35 },
      ]),
    ).toBe(false);

    // Near full frame noise (> 0.985)
    expect(
      isPlausibleDocumentQuad([
        { x: 0.001, y: 0.001 },
        { x: 0.999, y: 0.001 },
        { x: 0.999, y: 0.999 },
        { x: 0.001, y: 0.999 },
      ]),
    ).toBe(false);
  });

  it('reduces a 5-vertex chamfered/notched rectangle back to true 4 corners', () => {
    // Rectangle [0.1..0.9, 0.1..0.9] with a cut/chamfer at top-right corner
    const fivePts = [
      { x: 0.1, y: 0.1 },
      { x: 0.82, y: 0.1 },
      { x: 0.9, y: 0.18 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ];
    const reduced = reducePolygonToQuad(fivePts);
    expect(reduced).not.toBeNull();
    expect(reduced![0].x).toBeCloseTo(0.1, 2);
    expect(reduced![0].y).toBeCloseTo(0.1, 2);
    expect(reduced![1].x).toBeCloseTo(0.9, 2);
    expect(reduced![1].y).toBeCloseTo(0.1, 2);
    expect(reduced![2].x).toBeCloseTo(0.9, 2);
    expect(reduced![2].y).toBeCloseTo(0.9, 2);
    expect(reduced![3].x).toBeCloseTo(0.1, 2);
    expect(reduced![3].y).toBeCloseTo(0.9, 2);
  });

  it('fits trimmed lines robustly with outliers and computes exact intersection', () => {
    // Horizontal line y = 50 with 2 strong outliers, and vertical line x = 120 with 1 outlier
    const topPts = [
      { x: 20, y: 50 },
      { x: 40, y: 50 },
      { x: 60, y: 50 },
      { x: 80, y: 50 },
      { x: 100, y: 50 },
      { x: 110, y: 78 },
      { x: 120, y: 50 },
      { x: 140, y: 20 },
    ];
    const leftPts = [
      { x: 120, y: 60 },
      { x: 120, y: 90 },
      { x: 120, y: 120 },
      { x: 120, y: 150 },
      { x: 120, y: 180 },
      { x: 148, y: 195 },
    ];

    const lTop = fitTrimmedLine(topPts);
    const lLeft = fitTrimmedLine(leftPts);
    expect(lTop).not.toBeNull();
    expect(lLeft).not.toBeNull();

    const corner = intersectLines(lTop!, lLeft!);
    expect(corner).not.toBeNull();
    expect(corner!.x).toBeCloseTo(120, 1);
    expect(corner!.y).toBeCloseTo(50, 1);
  });

  it('smooths small jitter with EMA and snaps on large movement', () => {
    const prev = defaultFallbackQuad(0.1);
    const smallShift = orderQuadPoints([
      { x: 0.12, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ]);
    const smoothed = smoothQuad(prev, smallShift, 0.35, 0.08);
    expect(smoothed[0].x).toBeCloseTo(0.107, 3);

    const bigJump = defaultFallbackQuad(0.25);
    const snapped = smoothQuad(prev, bigJump, 0.35, 0.08);
    expect(maxQuadDelta(snapped, bigJump)).toBeCloseTo(0, 5);
  });

  it('computes exact fitted box eliminating letterbox drift', () => {
    expect(computeFittedBox(335, 584, 900, 1200)).toEqual({ width: 335, height: 447 });
    expect(computeFittedBox(1200, 500, 1920, 1080)).toEqual({ width: 889, height: 500 });
  });

  it('computes proportional warp dimensions and round-trips CW/CCW quad rotation', () => {
    const dims = computeWarpDimensions(
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      3000,
      4000,
      2048,
    );
    expect(dims).toEqual({ width: 1536, height: 2048 });

    const quad = orderQuadPoints([
      { x: 0.1, y: 0.2 },
      { x: 0.8, y: 0.2 },
      { x: 0.8, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ]);
    const rotated = rotateQuadClockwise(quad);
    expect(quadArea(rotated)).toBeCloseTo(quadArea(quad), 4);
    const back = rotateQuadCounterClockwise(rotated, 1);
    expect(maxQuadDelta(back, quad)).toBeLessThan(1e-6);

    for (const steps of [0, 1, 2, 3]) {
      let cw = quad;
      for (let i = 0; i < steps; i++) {
        cw = rotateQuadClockwise(cw);
      }
      const restored = rotateQuadCounterClockwise(cw, steps);
      expect(maxQuadDelta(restored, quad)).toBeLessThan(1e-6);
    }

    expect(nextRotation(0)).toBe(90);
    expect(nextRotation(270)).toBe(0);
  });
});
