/**
 * Path geometry.
 *
 * The enemy path is a polyline through grid cell centers built once from the
 * configured waypoints. Enemies store a single scalar `dist` (px travelled)
 * and are placed with `pointAtDistance`, which makes movement pure addition
 * (speed * dt) and frame-rate independent by construction.
 *
 * Endless stages need a new path per stage: buildPathPool generates a
 * deterministic pool of distinct paths (capped at 255 by config), and stage s
 * uses pool[(s-1) % pool.length]. Generation is pure integer math, so pools
 * are identical on every machine.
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
  /** Grid cells covered by the path ("col,row" keys) — towers may not be
   *  built here; barricades must be placed on these cells. */
  cells: Set<string>;
  /** The same cells in walking order (entry first), duplicates removed. */
  cellsOrdered: string[];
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
  // cell by cell covers exactly the path cells. `cellsOrdered` keeps the
  // walking order (entry first) with join duplicates removed — barricade
  // blocking distances are derived from it.
  const cells = new Set<string>();
  const cellsOrdered: string[] = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [c0, r0] = waypoints[i];
    const [c1, r1] = waypoints[i + 1];
    const stepC = Math.sign(c1 - c0);
    const stepR = Math.sign(r1 - r0);
    let col = c0;
    let row = r0;
    const addCell = () => {
      const key = cellKey(col, row);
      cells.add(key);
      if (cellsOrdered[cellsOrdered.length - 1] !== key) cellsOrdered.push(key);
    };
    addCell();
    while (col !== c1 || row !== r1) {
      col += stepC;
      row += stepR;
      addCell();
    }
  }

  return { points, segments, totalLength, cells, cellsOrdered };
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

/* ------------------------------------------------------------------ */
/* Deterministic path pool (endless stages)                            */
/* ------------------------------------------------------------------ */

export type Waypoint = readonly [number, number];
/** One full path: an ordered list of grid-cell waypoints. */
export type WaypointList = readonly (readonly [number, number])[];

/**
 * Deterministic PRNG (mulberry32). Pure integer math — the same seed always
 * produces the same sequence on every machine, which is what makes path
 * pools reproducible and testable.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One candidate path via a seeded random walk, or null when the walk got
 * stuck or broke the length bounds.
 *
 * Rules, all enforced by construction:
 *  - starts on the left edge (col 0), must end on the right edge (col cols-1)
 *  - alternating axis-aligned legs: horizontal right, then vertical
 *  - legs are 2..6 cells; a cell is never revisited, so paths cannot
 *    self-intersect and cannot reverse into their own previous cell
 */
function generateWaypoints(
  rand: () => number,
  cols: number,
  rows: number,
): Waypoint[] | null {
  let col = 0;
  let row = Math.floor(rand() * rows);
  const waypoints: Waypoint[] = [[col, row]];
  const visited = new Set<string>([cellKey(col, row)]);
  const last = (): Waypoint => waypoints[waypoints.length - 1];

  let guard = 0;
  while (col < cols - 1 && guard++ < 100) {
    // Horizontal leg: advance right as far as the leg length allows.
    const startCol = col;
    const hLen = 2 + Math.floor(rand() * 5); // 2..6 cells
    const targetCol = Math.min(cols - 1, col + hLen);
    while (col < targetCol && !visited.has(cellKey(col + 1, row))) {
      col++;
      visited.add(cellKey(col, row));
    }
    if (col === startCol) return null; // blocked — retry with another seed
    if (last()[0] !== col || last()[1] !== row) waypoints.push([col, row]);
    if (col >= cols - 1) break;

    // Vertical leg: move up or down; flip direction when blocked.
    const vLen = 2 + Math.floor(rand() * 4); // 2..5 cells
    let vdir = rand() < 0.5 ? 1 : -1;
    let moved = 0;
    while (moved < vLen) {
      const nr = row + vdir;
      if (nr < 0 || nr >= rows || visited.has(cellKey(col, nr))) {
        vdir = -vdir;
        const alt = row + vdir;
        if (alt < 0 || alt >= rows || visited.has(cellKey(col, alt))) break;
        row = alt;
      } else {
        row = nr;
      }
      visited.add(cellKey(col, row));
      moved++;
    }
    if (last()[0] !== col || last()[1] !== row) waypoints.push([col, row]);
  }

  if (col < cols - 1) return null; // never reached the right edge
  if (visited.size < 8 || visited.size > 60) return null; // length bounds
  return waypoints;
}

/** Stable signature of a waypoint list (pool dedup key). */
function waypointSignature(waypoints: WaypointList): string {
  return waypoints.map(([c, r]) => `${c}:${r}`).join("|");
}

/** Cache so repeated engines/tests share one pool build (same key = same pool). */
const poolCache = new Map<string, readonly WaypointList[]>();

/**
 * Deterministic pool of `size` distinct paths; `first` is always index 0.
 * Stage s plays pool[(s-1) % size] (see waypointsForStage), so every stage
 * within a cycle gets a unique path and the cycle repeats afterwards while
 * difficulty keeps scaling. Throws only if generation cannot fill the pool
 * (deterministic: if it works once, it always works).
 */
export function buildPathPool(
  size: number,
  grid: { cols: number; rows: number },
  first: WaypointList,
): readonly WaypointList[] {
  const key = `${grid.cols}x${grid.rows}:${size}:${waypointSignature(first)}`;
  const cached = poolCache.get(key);
  if (cached) return cached;

  const pool: WaypointList[] = [first];
  const seen = new Set<string>([waypointSignature(first)]);
  // Derived base seed: pure integer math, stable across machines.
  const baseSeed = (size * 2654435761) ^ 0x9e3779b9;
  let attempt = 0;
  const maxAttempts = size * 400;
  while (pool.length < size && attempt < maxAttempts) {
    attempt++;
    const candidate = generateWaypoints(
      mulberry32((baseSeed + attempt * 7919) >>> 0),
      grid.cols,
      grid.rows,
    );
    if (!candidate) continue;
    const sig = waypointSignature(candidate);
    if (seen.has(sig)) continue;
    seen.add(sig);
    pool.push(candidate);
  }
  if (pool.length < size) {
    throw new Error(`Path pool: generated only ${pool.length} distinct paths (need ${size})`);
  }

  const frozen: WaypointList[] = pool.map((wp) => Object.freeze(wp));
  const result = Object.freeze(frozen);
  poolCache.set(key, result);
  return result;
}

/** Waypoints for a stage: stage s uses pool index (s-1) % pool.length. */
export function waypointsForStage(stage: number, pool: readonly WaypointList[]): WaypointList {
  if (pool.length === 0) throw new Error("Path pool is empty");
  const index = (Math.max(1, Math.floor(stage)) - 1) % pool.length;
  return pool[index];
}