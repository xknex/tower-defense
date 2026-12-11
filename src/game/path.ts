/**
 * Path geometry: converts grid waypoints into a pixel polyline and answers
 * "where is distance `d` along the path?". Pure functions, no React.
 *
 * Each stage carries its own waypoints; the engine builds one PathData per
 * stage and swaps it when the stage changes.
 */

import type { Vec } from "./types";

export interface PathData {
  /** Polyline vertices in canvas pixels (cell centers). */
  points: Vec[];
  /** Length of each segment, in pixels. */
  segmentLengths: number[];
  /** Total path length, in pixels. */
  totalLength: number;
  /** Set of "col,row" keys for every on-grid cell the path occupies. */
  pathCells: Set<string>;
  /** Board-edge cell where enemies enter (portal marker). */
  entry: { col: number; row: number };
  /** Board-edge cell where enemies exit (portal marker). */
  exit: { col: number; row: number };
}

/** Stable string key for a grid cell. */
export function cellKey(col: number, row: number): string {
  return `${col},${row}`;
}

/**
 * Builds the path polyline and the set of blocked (path) cells from a
 * stage's waypoints. Waypoint segments must be axis-aligned.
 */
export function buildPath(
  waypoints: ReadonlyArray<readonly [number, number]>,
  grid: { cols: number; rows: number; tile: number },
): PathData {
  const { tile, cols, rows } = grid;
  const onGrid = (col: number, row: number) =>
    col >= 0 && col < cols && row >= 0 && row < rows;

  const points: Vec[] = waypoints.map(([col, row]) => ({
    x: (col + 0.5) * tile,
    y: (row + 0.5) * tile,
  }));

  const segmentLengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segmentLengths.push(len);
    totalLength += len;
  }

  // Mark every on-grid cell between consecutive waypoints as blocked.
  const pathCells = new Set<string>();
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [c0, r0] = waypoints[i];
    const [c1, r1] = waypoints[i + 1];
    const dc = Math.sign(c1 - c0);
    const dr = Math.sign(r1 - r0);
    let col = c0;
    let row = r0;
    // Guard against pathological configs (should never trigger with valid ones).
    let guard = 0;
    while ((col !== c1 || row !== r1) && guard++ < 10000) {
      if (onGrid(col, row)) pathCells.add(cellKey(col, row));
      col += dc;
      row += dr;
    }
    if (onGrid(c1, r1)) pathCells.add(cellKey(c1, r1));
  }

  // Entry/exit: the board-edge cells where enemies actually walk in and out.
  // Waypoints may start/end off-grid ([-1, r] / [cols, r]); step from the
  // off-grid endpoint toward the grid to find the first/last on-grid cell.
  let entry = { col: 0, row: 0 };
  let exit = { col: cols - 1, row: rows - 1 };
  {
    const [c0, r0] = waypoints[0];
    const [c1, r1] = waypoints[1];
    if (onGrid(c0, r0)) {
      entry = { col: c0, row: r0 };
    } else {
      const dc = Math.sign(c1 - c0);
      const dr = Math.sign(r1 - r0);
      let col = c0;
      let row = r0;
      let guard = 0;
      while (!onGrid(col, row) && guard++ < 10000) {
        col += dc;
        row += dr;
      }
      entry = { col, row };
    }
  }
  {
    const n = waypoints.length;
    const [cn, rn] = waypoints[n - 1];
    const [cn1, rn1] = waypoints[n - 2];
    if (onGrid(cn, rn)) {
      exit = { col: cn, row: rn };
    } else {
      const dc = Math.sign(cn1 - cn);
      const dr = Math.sign(rn1 - rn);
      let col = cn;
      let row = rn;
      let guard = 0;
      while (!onGrid(col, row) && guard++ < 10000) {
        col += dc;
        row += dr;
      }
      exit = { col, row };
    }
  }

  return { points, segmentLengths, totalLength, pathCells, entry, exit };
}

/**
 * Position at distance `dist` along the polyline. Clamped to the endpoints.
 * Used for enemy movement: each tick advances `dist` by speed × delta-time.
 */
export function pointAtDistance(path: PathData, dist: number): Vec {
  if (path.points.length === 0) return { x: 0, y: 0 };
  if (dist <= 0) return { ...path.points[0] };

  let remaining = dist;
  for (let i = 0; i < path.segmentLengths.length; i++) {
    const len = path.segmentLengths[i];
    if (remaining <= len) {
      const t = len === 0 ? 0 : remaining / len;
      const a = path.points[i];
      const b = path.points[i + 1];
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= len;
  }
  return { ...path.points[path.points.length - 1] };
}