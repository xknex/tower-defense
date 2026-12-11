/**
 * Path geometry tests — polyline construction, cell coverage, distance
 * sampling and input validation.
 */

import { describe, expect, it } from "vitest";
import { GRID, PATH_WAYPOINTS } from "@/game/config";
import {
  buildPath,
  buildPathPool,
  cellKey,
  pathLength,
  pointAtDistance,
  waypointsForStage,
} from "@/game/path";

describe("path geometry", () => {
  it("covers exactly the configured route cells", () => {
    const path = buildPath(PATH_WAYPOINTS, GRID.tile);
    // Corner cells of the S-route.
    expect(path.cells.has(cellKey(0, 2))).toBe(true);
    expect(path.cells.has(cellKey(4, 2))).toBe(true);
    expect(path.cells.has(cellKey(4, 8))).toBe(true);
    expect(path.cells.has(cellKey(9, 8))).toBe(true);
    expect(path.cells.has(cellKey(15, 7))).toBe(true);
    // A cell clearly away from the route.
    expect(path.cells.has(cellKey(2, 5))).toBe(false);
    expect(path.cells.has(cellKey(7, 1))).toBe(false);
  });

  it("computes the total length from segment lengths", () => {
    const path = buildPath(PATH_WAYPOINTS, GRID.tile);
    const tile = GRID.tile;
    // Waypoint deltas in cells: 4, 6, 5, 4, 4, 3, 2 -> (4+6+5+4+4+3+2)*tile
    expect(pathLength(path)).toBe(28 * tile);
  });

  it("samples positions and headings along the path", () => {
    const path = buildPath(PATH_WAYPOINTS, GRID.tile);
    const start = pointAtDistance(path, 0);
    expect(start.x).toBeCloseTo(GRID.tile / 2, 6);
    expect(start.y).toBeCloseTo(2 * GRID.tile + GRID.tile / 2, 6);
    // First segment runs right: heading 0.
    expect(start.angle).toBeCloseTo(0, 6);
    // Middle of the first segment.
    const mid = pointAtDistance(path, 2 * GRID.tile);
    expect(mid.x).toBeCloseTo(GRID.tile / 2 + 2 * GRID.tile, 6);
  });

  it("clamps distances outside the path without producing NaN", () => {
    const path = buildPath(PATH_WAYPOINTS, GRID.tile);
    const before = pointAtDistance(path, -500);
    const after = pointAtDistance(path, path.totalLength + 500);
    expect(before.x).toBe(path.points[0].x);
    expect(before.y).toBe(path.points[0].y);
    const last = path.points[path.points.length - 1];
    expect(after.x).toBe(last.x);
    expect(after.y).toBe(last.y);
    expect(Number.isFinite(before.x + before.y + after.x + after.y)).toBe(true);
  });

  it("rejects degenerate waypoint lists", () => {
    expect(() => buildPath([[0, 0]], GRID.tile)).toThrow();
    expect(() => buildPath([], GRID.tile)).toThrow();
    expect(() =>
      buildPath(
        [
          [0, 0],
          [0, 0],
        ],
        GRID.tile,
      ),
    ).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* Stage path pool                                                      */
/* ------------------------------------------------------------------ */

describe("stage path pool", () => {
  const sig = (wp: readonly (readonly [number, number])[]) =>
    wp.map((p) => p.join(",")).join(";");

  it("generates exactly `size` distinct, valid paths deterministically", () => {
    const pool = buildPathPool(255, GRID, PATH_WAYPOINTS);
    expect(pool).toHaveLength(255);

    // All 255 entries are distinct.
    const sigs = pool.map(sig);
    expect(new Set(sigs).size).toBe(255);

    // Deterministic: the same call returns the cached, frozen pool.
    const again = buildPathPool(255, GRID, PATH_WAYPOINTS);
    expect(again).toBe(pool);

    // Every entry is a valid path whose cells never repeat (no self-crossings).
    for (const wp of pool) {
      const geometry = buildPath(wp, GRID.tile);
      const ordered = geometry.cellsOrdered;
      expect(new Set(ordered).size).toBe(ordered.length);
    }
  });

  it("keeps the hand-authored route first and cycles by stage", () => {
    const pool = buildPathPool(255, GRID, PATH_WAYPOINTS);
    expect(waypointsForStage(1, pool)).toBe(PATH_WAYPOINTS);
    expect(waypointsForStage(2, pool)).toBe(pool[1]);
    expect(waypointsForStage(5, pool)).toBe(pool[4]);
    // Stage 256 wraps back to the first path.
    expect(waypointsForStage(256, pool)).toBe(PATH_WAYPOINTS);
    // Stage 0 / negative clamp to the first path.
    expect(waypointsForStage(0, pool)).toBe(PATH_WAYPOINTS);
  });

  it("throws on an empty pool", () => {
    expect(() => waypointsForStage(1, [])).toThrow();
  });
});