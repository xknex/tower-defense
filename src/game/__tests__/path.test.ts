/**
 * Path geometry tests — polyline construction, cell coverage, distance
 * sampling and input validation.
 */

import { describe, expect, it } from "vitest";
import { GRID, PATH_WAYPOINTS } from "@/game/config";
import { buildPath, cellKey, pathLength, pointAtDistance } from "@/game/path";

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