/**
 * Path geometry.
 *
 * The enemy path is a polyline through grid cell centers built once from the
 * configured waypoints. Enemies store a single scalar `dist` (px travelled)
 * and are placed with `pointAtDistance`, which makes movement pure addition
 * (speed * dt) and frame-rate independent by construction.
 *
 * This module is pure math: no DOM, no React, no side effects.
 */

import type { Vec } from "./types";

export interface PathSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length: number;
  /** Unit direction of the segment. */
  dirX: number;
  dirY: number;
}

export interface PathGeometry {
  /** Pixel-space waypoints (cell centers). */
  points: Vec[];
  segments: PathSegment[];
  totalLength: number;
  /** Grid cells covered by the path ("col,row" keys) — not buildable. */
  cells: Set<string>;
}

/** Canonical grid-cell key used everywhere (engine, renderer, tests). */
export function cellKey(col: number, row: number): string {
  return `${col},${row}`;
}

/**
 * Build the path polyline and the set of covered cells.
 *
 * @param waypoints grid cell coordinates [col, row]; axis-aligned segments only
 * @param tile      tile size in px
 */
export function buildPath(
  waypoints: readonly (readonly [number, number])[],
  tile: number,
): PathGeometry {
  if (waypoints.length < 2) {
    throw new Error("Path needs at least two waypoints");
  }

  const points: Vec[] = waypoints.map(([col, row]) => ({
    x: col * tile + tile / 2,
    y: row * tile + tile / 2,
  }));

  const segments: PathSegment[] = [];
  let totalLength = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      throw new Error(`Duplicate waypoints at index ${i}`);
    }
    segments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, length, dirX: dx / length, dirY: dy / length });
    totalLength += length;
  }

  // Mark every grid cell the polyline passes through. Waypoints are cell
  // centers and segments are axis-aligned, so walking waypoint-to-waypoint
  // cell by cell covers exactly the path cells.
  const cells = new Set<string>();
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [c0, r0] = waypoints[i];
    const [c1, r1] = waypoints[i + 1];
    const stepC = Math.sign(c1 - c0);
    const stepR = Math.sign(r1 - r0);
    let col = c0;
    let row = r0;
    cells.add(cellKey(col, row));
    while (col !== c1 || row !== r1) {
      col += stepC;
      row += stepR;
      cells.add(cellKey(col, row));
    }
  }

  return { points, segments, totalLength, cells };
}

export interface PathPoint {
  x: number;
  y: number;
  /** Travel direction in radians at this distance. */
  angle: number;
}

/**
 * Position and heading at a travelled distance along the path.
 * Distances outside [0, totalLength] are clamped, so callers never get NaN.
 */
export function pointAtDistance(path: PathGeometry, dist: number): PathPoint {
  const clamped = Math.max(0, Math.min(dist, path.totalLength));
  let remaining = clamped;
  for (const seg of path.segments) {
    if (remaining <= seg.length) {
      const t = seg.length === 0 ? 0 : remaining / seg.length;
      return {
        x: seg.x1 + (seg.x2 - seg.x1) * t,
        y: seg.y1 + (seg.y2 - seg.y1) * t,
        angle: Math.atan2(seg.dirY, seg.dirX),
      };
    }
    remaining -= seg.length;
  }
  // Floating-point edge: land exactly on the final point.
  const last = path.segments[path.segments.length - 1];
  return { x: last.x2, y: last.y2, angle: Math.atan2(last.dirY, last.dirX) };
}

/** Total path length in px (used for leak detection and traversal estimates). */
export function pathLength(path: PathGeometry): number {
  return path.totalLength;
}