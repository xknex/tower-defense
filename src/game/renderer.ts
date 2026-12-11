/**
 * Canvas renderer — draws the game state with shapes, gradients and
 * procedurally generated textures only. No images, no fonts to load, no
 * assets: every texture (terrain grain, cobblestones, glows) is drawn with
 * canvas primitives and a seeded RNG, so it is deterministic and costs
 * nothing to load.
 *
 * Pure function of the engine state; it never mutates the state and never
 * touches React. The static board (terrain + path) is rendered once into an
 * offscreen canvas and blitted each frame; only the moving parts are redrawn.
 */

import { cellKey, type PathData } from "./path";
import type {
  Enemy,
  Effect,
  GameConfig,
  GameState,
  Tower,
  TowerDef,
  TowerTypeId,
} from "./types";

const TAU = Math.PI * 2;

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  path: PathData,
  config: GameConfig,
): void {
  const { cols, rows, tile } = config.grid;
  const width = cols * tile;
  const height = rows * tile;
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();

  // Static board: terrain texture + cobbled path + vignette + portal glows.
  ctx.drawImage(getBackgroundCanvas(config, path), 0, 0, width, height);

  drawPortalPulses(ctx, config, path, now);
  if (state.placingType) drawBuildableHint(ctx, state, path, config);
  for (const tower of state.towers) drawTower(ctx, tower, config);
  drawRangeIndicators(ctx, state, config, now);
  for (const enemy of state.enemies) drawEnemy(ctx, enemy, path);
  for (const effect of state.effects) drawEffect(ctx, effect, tile);
  drawPlacementGhost(ctx, state, path, config);
}

// ---------------------------------------------------------------------------
// Deterministic randomness (textures must not flicker between frames)
// ---------------------------------------------------------------------------

/** Small, fast, seedable PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable per-cell seed so each tile keeps the same texture forever. */
function cellSeed(col: number, row: number): number {
  return ((col + 1) * 73856093) ^ ((row + 1) * 19349663);
}

// ---------------------------------------------------------------------------
// Static background (cached offscreen canvas)
// ---------------------------------------------------------------------------

interface BackgroundCache {
  key: string;
  canvas: HTMLCanvasElement;
}

let bgCache: BackgroundCache | null = null;

function getBackgroundCanvas(config: GameConfig, path: PathData): HTMLCanvasElement {
  const { cols, rows, tile } = config.grid;
  const key = `${cols}x${rows}x${tile}#${path.points.map((p) => `${p.x},${p.y}`).join(";")}`;
  if (bgCache && bgCache.key === key) return bgCache.canvas;
  const canvas = buildBackground(config, path);
  bgCache = { key, canvas };
  return canvas;
}

function buildBackground(config: GameConfig, path: PathData): HTMLCanvasElement {
  const { cols, rows, tile } = config.grid;
  const width = cols * tile;
  const height = rows * tile;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas; // Degenerate context: the frame will simply be empty.

  // --- Terrain base: navy checkerboard with per-tile brightness jitter ---
  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, width, height);
  const boardRng = mulberry32(97531);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * tile;
      const y = row * tile;
      ctx.fillStyle = (col + row) % 2 === 0 ? "#0e1629" : "#0b1220";
      ctx.fillRect(x, y, tile, tile);
      // Subtle per-tile brightness variation so the field reads as terrain.
      const j = boardRng();
      if (j < 0.5) {
        ctx.fillStyle = `rgba(148, 163, 184, ${(0.02 + j * 0.03).toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(2, 6, 23, ${(0.05 + boardRng() * 0.08).toFixed(3)})`;
      }
      ctx.fillRect(x, y, tile, tile);
    }
  }

  // --- Large-scale mottling: soft dark patches for an organic feel ---
  const patchRng = mulberry32(24680);
  for (let i = 0; i < 14; i++) {
    const px = patchRng() * width;
    const py = patchRng() * height;
    const pr = 28 + patchRng() * 46;
    const g = ctx.createRadialGradient(px, py, 0, px, py, pr);
    g.addColorStop(0, `rgba(2, 6, 23, ${(0.10 + patchRng() * 0.08).toFixed(3)})`);
    g.addColorStop(1, "rgba(2, 6, 23, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, TAU);
    ctx.fill();
  }

  // --- Terrain grain: seeded speckles + occasional grass tufts ---
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (path.pathCells.has(cellKey(col, row))) continue;
      const rng = mulberry32(cellSeed(col, row));
      const x0 = col * tile;
      const y0 = row * tile;
      for (let i = 0; i < 9; i++) {
        const px = x0 + 2 + rng() * (tile - 4);
        const py = y0 + 2 + rng() * (tile - 4);
        const r = 0.5 + rng() * 1.2;
        ctx.fillStyle =
          rng() < 0.68 ? "rgba(148, 163, 184, 0.10)" : "rgba(74, 222, 128, 0.08)";
        ctx.beginPath();
        ctx.arc(px, py, r, 0, TAU);
        ctx.fill();
      }
      // A few tufts: tiny vertical grass strokes.
      if (rng() < 0.45) {
        const tx = x0 + 6 + rng() * (tile - 12);
        const ty = y0 + 12 + rng() * (tile - 18);
        ctx.strokeStyle = "rgba(74, 222, 128, 0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - 1.5, ty - 4);
        ctx.moveTo(tx + 2, ty);
        ctx.lineTo(tx + 3, ty - 3.5);
        ctx.stroke();
      }
      // Occasional pebble on open ground.
      if (rng() < 0.12) {
        const px = x0 + 8 + rng() * (tile - 16);
        const py = y0 + 8 + rng() * (tile - 16);
        ctx.fillStyle = "rgba(100, 116, 139, 0.25)";
        ctx.beginPath();
        ctx.ellipse(px, py, 2.2, 1.6, rng() * Math.PI, 0, TAU);
        ctx.fill();
      }
    }
  }

  // --- Path: dirt base + seeded cobblestones + defined edges ---
  const cobbleTones = ["#3b4a61", "#2e3c52", "#45566f", "#374761", "#414f66"];
  for (const key of path.pathCells) {
    const [col, row] = key.split(",").map(Number);
    const x0 = col * tile;
    const y0 = row * tile;
    ctx.fillStyle = "#334155";
    ctx.fillRect(x0, y0, tile, tile);
    const rng = mulberry32(cellSeed(col, row) + 7);
    const stones = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < stones; i++) {
      const px = x0 + 5 + rng() * (tile - 10);
      const py = y0 + 5 + rng() * (tile - 10);
      const rx = 3.5 + rng() * 4.5;
      const ry = rx * (0.65 + rng() * 0.35);
      const tone = cobbleTones[Math.floor(rng() * cobbleTones.length)];
      ctx.fillStyle = tone;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();
      // Top-left highlight on each stone.
      ctx.fillStyle = "rgba(203, 213, 225, 0.10)";
      ctx.beginPath();
      ctx.ellipse(px - rx * 0.25, py - ry * 0.35, rx * 0.45, ry * 0.35, 0, 0, TAU);
      ctx.fill();
    }
  }

  // Path edge shadows where the road meets terrain.
  ctx.strokeStyle = "rgba(2, 6, 23, 0.55)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (const key of path.pathCells) {
    const [col, row] = key.split(",").map(Number);
    const x0 = col * tile;
    const y0 = row * tile;
    const sides: ReadonlyArray<readonly [number, number]> = [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ];
    for (const [dc, dr] of sides) {
      if (path.pathCells.has(cellKey(col + dc, row + dr))) continue;
      if (dc === 0) {
        const y = dr === -1 ? y0 : y0 + tile;
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + tile, y);
      } else {
        const x = dc === -1 ? x0 : x0 + tile;
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + tile);
      }
    }
  }
  ctx.stroke();

  // Dashed centerline for orientation.
  ctx.strokeStyle = "rgba(203, 213, 225, 0.16)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  path.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
  ctx.setLineDash([]);

  // --- Grid lines (very subtle, over terrain only) ---
  ctx.strokeStyle = "rgba(148, 163, 184, 0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let col = 0; col <= cols; col++) {
    ctx.moveTo(col * tile + 0.5, 0);
    ctx.lineTo(col * tile + 0.5, height);
  }
  for (let row = 0; row <= rows; row++) {
    ctx.moveTo(0, row * tile + 0.5);
    ctx.lineTo(width, row * tile + 0.5);
  }
  ctx.stroke();

  // --- Vignette: darken the board edges ---
  const vignette = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.35,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.72,
  );
  vignette.addColorStop(0, "rgba(2, 6, 23, 0)");
  vignette.addColorStop(1, "rgba(2, 6, 23, 0.42)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);

  // --- Static portal glows at entry/exit ---
  const { entry, exit } = path;
  drawStaticGlow(ctx, (entry.col + 0.5) * tile, (entry.row + 0.5) * tile, tile, "#4ade80");
  drawStaticGlow(ctx, (exit.col + 0.5) * tile, (exit.row + 0.5) * tile, tile, "#f87171");

  return canvas;
}

function drawStaticGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, size * 0.9);
  g.addColorStop(0, withAlpha(color, 0.28));
  g.addColorStop(1, "rgba(2, 6, 23, 0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, size * 0.9, 0, TAU);
  ctx.fill();
}

// ---------------------------------------------------------------------------
// Entry / exit portals (dynamic pulse on top of the static glow)
// ---------------------------------------------------------------------------

function drawPortalPulses(
  ctx: CanvasRenderingContext2D,
  config: GameConfig,
  path: PathData,
  now: number,
): void {
  const { tile } = config.grid;
  const { entry, exit } = path;
  const pulse = 0.5 + 0.5 * Math.sin(now / 450);
  drawPortal(
    ctx,
    (entry.col + 0.5) * tile,
    (entry.row + 0.5) * tile,
    tile,
    "#4ade80",
    pulse,
    0,
  );
  drawPortal(
    ctx,
    (exit.col + 0.5) * tile,
    (exit.row + 0.5) * tile,
    tile,
    "#f87171",
    1 - pulse,
    Math.PI,
  );
}

function drawPortal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  pulse: number,
  rotation: number,
): void {
  // Pulsing ring.
  ctx.strokeStyle = withAlpha(color, 0.2 + pulse * 0.35);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, size * 0.3 + pulse * 3, 0, TAU);
  ctx.stroke();
  // Chevron.
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = color;
  const r = size * 0.26;
  ctx.beginPath();
  ctx.moveTo(-r, -r);
  ctx.lineTo(r, 0);
  ctx.lineTo(-r, r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Faint green tint on valid build cells while a tower type is selected. */
function drawBuildableHint(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  path: PathData,
  config: GameConfig,
): void {
  const { cols, rows, tile } = config.grid;
  ctx.fillStyle = "rgba(74, 222, 128, 0.06)";
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const key = cellKey(col, row);
      if (path.pathCells.has(key)) continue;
      if (state.towers.some((t) => t.col === col && t.row === row)) continue;
      ctx.fillRect(col * tile + 2, row * tile + 2, tile - 4, tile - 4);
    }
  }
}

// ---------------------------------------------------------------------------
// Towers
// ---------------------------------------------------------------------------

function drawTower(ctx: CanvasRenderingContext2D, tower: Tower, config: GameConfig): void {
  const def = config.towers[tower.typeId];
  const { x, y } = tower.pos;
  const r = config.grid.tile * 0.37;
  drawTowerBody(ctx, x, y, tower.typeId, tower.level, def, r, tower.cooldown);
  drawLevelStuds(ctx, x, y, r, tower.level);
}

/**
 * Draws one tower at (x, y). Shared by placed towers and the placement ghost.
 * `cooldown` (seconds until ready) drives a muzzle glow right after firing.
 */
function drawTowerBody(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  typeId: TowerTypeId,
  level: number,
  def: TowerDef,
  r: number,
  cooldown: number,
): void {
  // Ground shadow.
  ctx.fillStyle = "rgba(2, 6, 23, 0.4)";
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.55, r * 1.05, r * 0.45, 0, 0, TAU);
  ctx.fill();

  // Octagonal platform with a vertical gradient (lit from above).
  const platform = ctx.createLinearGradient(x, y - r, x, y + r);
  platform.addColorStop(0, "#46587a");
  platform.addColorStop(0.55, "#2b3950");
  platform.addColorStop(1, "#111a2b");
  polygonPath(ctx, x, y, r, 8, Math.PI / 8);
  ctx.fillStyle = platform;
  ctx.fill();
  ctx.strokeStyle = withAlpha(def.color, 0.85);
  ctx.lineWidth = 2;
  ctx.stroke();
  // Top-edge highlight so the platform reads as a raised disc.
  ctx.strokeStyle = "rgba(226, 232, 240, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.94, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();

  // Inner ring detail.
  ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.72, 0, TAU);
  ctx.stroke();

  // Upgrade rings for higher levels.
  if (level >= 2) {
    ctx.strokeStyle = withAlpha(def.color, 0.5);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.86, 0, TAU);
    ctx.stroke();
  }
  if (level >= 3) {
    ctx.strokeStyle = withAlpha(def.color, 0.3);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.97, 0, TAU);
    ctx.stroke();
  }

  // Type-specific turret.
  if (typeId === "arrow") drawArrowTurret(ctx, x, y, r, def.color);
  else if (typeId === "cannon") drawCannonTurret(ctx, x, y, r, def.color);
  else drawFrostTurret(ctx, x, y, r, def.color);

  // Muzzle glow right after firing (cooldown counts down from its max).
  if (cooldown > 0) {
    const tipY = typeId === "cannon" ? y - r * 0.95 : y - r * 0.65;
    const glow = ctx.createRadialGradient(x, tipY, 0, x, tipY, r * 0.55);
    glow.addColorStop(0, withAlpha(def.color, Math.min(0.55, cooldown * 0.8)));
    glow.addColorStop(1, "rgba(2, 6, 23, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, tipY, r * 0.55, 0, TAU);
    ctx.fill();
  }
}

function drawArrowTurret(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
): void {
  const bowR = r * 0.55;
  const bowY = y + r * 0.15;
  const a0 = -Math.PI * 0.85;
  const a1 = -Math.PI * 0.15;
  // Bow (arc opening upward).
  ctx.strokeStyle = withAlpha(color, 0.95);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, bowY, bowR, a0, a1);
  ctx.stroke();
  // String.
  ctx.strokeStyle = "rgba(226, 232, 240, 0.7)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(a0) * bowR, bowY + Math.sin(a0) * bowR);
  ctx.lineTo(x + Math.cos(a1) * bowR, bowY + Math.sin(a1) * bowR);
  ctx.stroke();
  // Arrow shaft + head.
  ctx.strokeStyle = withAlpha(color, 0.95);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, bowY + r * 0.35);
  ctx.lineTo(x, y - r * 0.75);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.95);
  ctx.lineTo(x + r * 0.18, y - r * 0.6);
  ctx.lineTo(x - r * 0.18, y - r * 0.6);
  ctx.closePath();
  ctx.fill();
}

function drawCannonTurret(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
): void {
  // Barrel pointing up.
  ctx.fillStyle = "#374151";
  ctx.fillRect(x - r * 0.22, y - r * 0.95, r * 0.44, r * 0.95);
  ctx.strokeStyle = "rgba(15, 23, 42, 0.6)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x - r * 0.22, y - r * 0.95, r * 0.44, r * 0.95);
  // Muzzle.
  ctx.fillStyle = "#111827";
  ctx.beginPath();
  ctx.ellipse(x, y - r * 0.95, r * 0.26, r * 0.13, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = withAlpha(color, 0.7);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Dome base.
  ctx.fillStyle = withAlpha(color, 0.85);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.42, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
  ctx.beginPath();
  ctx.arc(x - r * 0.14, y - r * 0.16, r * 0.12, 0, TAU);
  ctx.fill();
  // Rivets around the dome.
  ctx.fillStyle = "rgba(15, 23, 42, 0.7)";
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * r * 0.58, y + Math.sin(a) * r * 0.58, 1.4, 0, TAU);
    ctx.fill();
  }
}

function drawFrostTurret(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
): void {
  // Aura around the crystal.
  const aura = ctx.createRadialGradient(x, y, 0, x, y, r * 0.8);
  aura.addColorStop(0, withAlpha(color, 0.3));
  aura.addColorStop(1, "rgba(2, 6, 23, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.8, 0, TAU);
  ctx.fill();
  // Crystal (diamond) with facets.
  ctx.fillStyle = withAlpha(color, 0.85);
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.7);
  ctx.lineTo(x + r * 0.5, y);
  ctx.lineTo(x, y + r * 0.5);
  ctx.lineTo(x - r * 0.5, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#a5f3fc";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Facet lines.
  ctx.strokeStyle = "rgba(224, 242, 254, 0.6)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.7);
  ctx.lineTo(x, y + r * 0.5);
  ctx.moveTo(x - r * 0.5, y);
  ctx.lineTo(x + r * 0.5, y);
  ctx.stroke();
}

/**
 * Level indicator: small studs riveted onto the platform's bottom edge, so
 * they read as part of the tower rather than floating markers.
 */
function drawLevelStuds(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  level: number,
): void {
  const sy = y + r * 0.66;
  for (let i = 0; i < level; i++) {
    const px = x - (level - 1) * 4.5 + i * 9;
    ctx.fillStyle = "#cbd5e1";
    ctx.beginPath();
    ctx.arc(px, sy, 2.6, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "rgba(2, 6, 23, 0.7)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    ctx.beginPath();
    ctx.arc(px - 0.7, sy - 0.7, 0.9, 0, TAU);
    ctx.fill();
  }
}

/** Range circles for the selected tower and the tower under the cursor. */
function drawRangeIndicators(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  config: GameConfig,
  now: number,
): void {
  const hoverCell = state.hoverCell;
  const hovered = hoverCell
    ? state.towers.find((t) => t.col === hoverCell.col && t.row === hoverCell.row)
    : undefined;

  const selected =
    state.selectedTowerId !== null
      ? state.towers.find((t) => t.id === state.selectedTowerId)
      : undefined;

  if (selected) drawRange(ctx, selected, config, "#38bdf8", 0.1, now);
  if (hovered && hovered.id !== selected?.id) {
    drawRange(ctx, hovered, config, "#94a3b8", 0.07, now);
  }
}

function drawRange(
  ctx: CanvasRenderingContext2D,
  tower: Tower,
  config: GameConfig,
  color: string,
  fillAlpha: number,
  now: number,
): void {
  const def = config.towers[tower.typeId];
  const stats = def.levels[Math.min(tower.level, def.levels.length) - 1];
  ctx.beginPath();
  ctx.arc(tower.pos.x, tower.pos.y, stats.range, 0, TAU);
  ctx.fillStyle = withAlpha(color, fillAlpha);
  ctx.fill();
  // Gentle breathing on the rim so selection reads clearly.
  const rim = 0.45 + 0.15 * Math.sin(now / 350);
  ctx.strokeStyle = withAlpha(color, rim);
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

/** Heading (radians) of the path direction at distance `dist`. */
function headingAtDistance(path: PathData, dist: number): number {
  let remaining = Math.max(0, dist);
  for (let i = 0; i < path.segmentLengths.length; i++) {
    const len = path.segmentLengths[i];
    if (remaining <= len || i === path.segmentLengths.length - 1) {
      const a = path.points[i];
      const b = path.points[i + 1];
      return Math.atan2(b.y - a.y, b.x - a.x);
    }
    remaining -= len;
  }
  return 0;
}

function drawEnemy(ctx: CanvasRenderingContext2D, enemy: Enemy, path: PathData): void {
  const { x, y } = enemy.pos;
  const r = enemy.radius;
  const heading = headingAtDistance(path, enemy.dist);

  // Ground shadow.
  ctx.fillStyle = "rgba(2, 6, 23, 0.35)";
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.7, r * 0.9, r * 0.4, 0, 0, TAU);
  ctx.fill();

  // Scout speed streaks trailing behind (drawn before the body).
  if (enemy.typeId === "scout") {
    const back = heading + Math.PI;
    const px = -Math.sin(back);
    const py = Math.cos(back);
    ctx.strokeStyle = withAlpha(enemy.color, 0.5);
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const side of [-0.5, 0, 0.5]) {
      const sx = x + Math.cos(back) * r * 0.9 + px * side * r;
      const sy = y + Math.sin(back) * r * 0.9 + py * side * r;
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(back) * r * 0.9, sy + Math.sin(back) * r * 0.9);
    }
    ctx.stroke();
  }

  // Boss spikes (drawn before the body so it covers their inner halves).
  if (enemy.typeId === "boss") {
    ctx.fillStyle = shade(enemy.color, -0.35);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + heading;
      const tipX = x + Math.cos(a) * r * 1.45;
      const tipY = y + Math.sin(a) * r * 1.45;
      const b0 = a - 0.22;
      const b1 = a + 0.22;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(b0) * r * 0.85, y + Math.sin(b0) * r * 0.85);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(x + Math.cos(b1) * r * 0.85, y + Math.sin(b1) * r * 0.85);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Body: shaded sphere lit from the upper left.
  const body = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.15, x, y, r);
  body.addColorStop(0, shade(enemy.color, 0.55));
  body.addColorStop(0.55, enemy.color);
  body.addColorStop(1, shade(enemy.color, -0.5));
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = shade(enemy.color, -0.7);
  ctx.lineWidth = 2;
  ctx.stroke();

  // Type details on top of the body.
  if (enemy.typeId === "brute") {
    // Hexagonal armor plate + rivets.
    ctx.strokeStyle = shade(enemy.color, -0.5);
    ctx.lineWidth = 2;
    polygonPath(ctx, x, y, r * 0.72, 6, Math.PI / 6);
    ctx.stroke();
    ctx.fillStyle = shade(enemy.color, 0.35);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + heading;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45, 1.5, 0, TAU);
      ctx.fill();
    }
  } else if (enemy.typeId === "boss") {
    // Inner glow ring + darker core.
    ctx.strokeStyle = withAlpha("#fca5a5", 0.55);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.62, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = shade(enemy.color, -0.55);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, TAU);
    ctx.fill();
  }

  // Eyes facing the direction of travel.
  drawEyes(ctx, x, y, r, heading);

  // Slow effect: icy tint, ring and frost speckles.
  if (enemy.slowTimer > 0) {
    ctx.fillStyle = "rgba(103, 232, 249, 0.22)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "rgba(103, 232, 249, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r + 3, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = "rgba(224, 242, 254, 0.9)";
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + 0.6;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * (r + 3), y + Math.sin(a) * (r + 3), 1.3, 0, TAU);
      ctx.fill();
    }
  }

  drawHealthBar(ctx, enemy);
}

function drawEyes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  heading: number,
): void {
  const fx = Math.cos(heading);
  const fy = Math.sin(heading);
  const px = -fy;
  const py = fx;
  const er = Math.max(1.6, r * 0.17);
  for (const side of [-1, 1]) {
    const cx = x + fx * r * 0.35 + px * r * 0.32 * side;
    const cy = y + fy * r * 0.35 + py * r * 0.32 * side;
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(cx, cy, er, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(cx + fx * er * 0.35, cy + fy * er * 0.35, er * 0.5, 0, TAU);
    ctx.fill();
  }
}

function drawHealthBar(ctx: CanvasRenderingContext2D, enemy: Enemy): void {
  const ratio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 0;
  const barW = enemy.radius * 2;
  const barH = 4;
  const barX = enemy.pos.x - enemy.radius;
  const barY = enemy.pos.y - enemy.radius - 9;
  // Frame.
  ctx.fillStyle = "rgba(2, 6, 23, 0.85)";
  ctx.fillRect(barX - 1.5, barY - 1.5, barW + 3, barH + 3);
  // Fill with a subtle vertical gradient.
  const color = ratio > 0.5 ? "#4ade80" : ratio > 0.25 ? "#facc15" : "#f87171";
  const g = ctx.createLinearGradient(barX, barY, barX, barY + barH);
  g.addColorStop(0, shade(color, 0.3));
  g.addColorStop(1, color);
  ctx.fillStyle = g;
  ctx.fillRect(barX, barY, barW * Math.max(0, ratio), barH);
}

// ---------------------------------------------------------------------------
// Effects (cosmetic only)
// ---------------------------------------------------------------------------

function drawEffect(
  ctx: CanvasRenderingContext2D,
  effect: Effect,
  tile: number,
): void {
  const alpha = Math.max(0, effect.ttl / effect.maxTtl);
  const progress = 1 - alpha; // 0 → 1 over the effect lifetime

  if (effect.kind === "shot" && effect.from && effect.to) {
    const color = effect.color ?? "#e2e8f0";
    // Wide glow pass + bright core pass.
    ctx.strokeStyle = withAlpha(color, alpha * 0.3);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(effect.from.x, effect.from.y);
    ctx.lineTo(effect.to.x, effect.to.y);
    ctx.stroke();
    ctx.strokeStyle = withAlpha("#f8fafc", alpha * 0.9);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(effect.from.x, effect.from.y);
    ctx.lineTo(effect.to.x, effect.to.y);
    ctx.stroke();
    // Impact spark.
    ctx.fillStyle = withAlpha("#f8fafc", alpha * 0.8);
    ctx.beginPath();
    ctx.arc(effect.to.x, effect.to.y, 2.5, 0, TAU);
    ctx.fill();
  } else if (effect.kind === "blast" && effect.to) {
    const color = effect.color ?? "#fbbf24";
    const R = (effect.radius ?? 20) * (1 + progress * 0.25);
    // Expanding flash.
    const flash = ctx.createRadialGradient(effect.to.x, effect.to.y, 0, effect.to.x, effect.to.y, R);
    flash.addColorStop(0, withAlpha(color, alpha * 0.55));
    flash.addColorStop(0.6, withAlpha("#ef4444", alpha * 0.25));
    flash.addColorStop(1, "rgba(2, 6, 23, 0)");
    ctx.fillStyle = flash;
    ctx.beginPath();
    ctx.arc(effect.to.x, effect.to.y, R, 0, TAU);
    ctx.fill();
    // Shockwave ring.
    ctx.strokeStyle = withAlpha(color, alpha * 0.8);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(effect.to.x, effect.to.y, R, 0, TAU);
    ctx.stroke();
    // Seeded debris flying outward.
    const rng = mulberry32(Math.round(effect.to.x * 13 + effect.to.y * 7));
    ctx.fillStyle = withAlpha(color, alpha * 0.9);
    for (let i = 0; i < 7; i++) {
      const a = rng() * TAU;
      const d = R * (0.35 + progress * 0.75);
      ctx.beginPath();
      ctx.arc(effect.to.x + Math.cos(a) * d, effect.to.y + Math.sin(a) * d, 1.6, 0, TAU);
      ctx.fill();
    }
  } else if (effect.kind === "pop" && effect.to) {
    const color = effect.color ?? "#e2e8f0";
    const radius = effect.radius ?? 10;
    // Early flash.
    if (alpha > 0.6) {
      ctx.fillStyle = withAlpha(color, alpha * 0.5);
      ctx.beginPath();
      ctx.arc(effect.to.x, effect.to.y, radius * 0.8, 0, TAU);
      ctx.fill();
    }
    // Particle burst.
    const rng = mulberry32(Math.round(effect.to.x * 31 + effect.to.y * 17));
    for (let i = 0; i < 9; i++) {
      const a = rng() * TAU;
      const d = radius * (0.4 + progress * 1.5);
      const size = (1.2 + rng() * 1.8) * (alpha * 0.8 + 0.2);
      ctx.fillStyle = withAlpha(color, alpha * 0.85);
      ctx.beginPath();
      ctx.arc(effect.to.x + Math.cos(a) * d, effect.to.y + Math.sin(a) * d, size, 0, TAU);
      ctx.fill();
    }
  } else if (effect.kind === "invalid" && effect.col !== undefined && effect.row !== undefined) {
    // Red flash, border and X on the rejected cell (placement feedback).
    const x0 = effect.col * tile;
    const y0 = effect.row * tile;
    ctx.fillStyle = withAlpha("#ef4444", alpha * 0.4);
    ctx.fillRect(x0, y0, tile, tile);
    ctx.strokeStyle = withAlpha("#ef4444", alpha * 0.9);
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 + 2, y0 + 2, tile - 4, tile - 4);
    ctx.beginPath();
    ctx.moveTo(x0 + 9, y0 + 9);
    ctx.lineTo(x0 + tile - 9, y0 + tile - 9);
    ctx.moveTo(x0 + tile - 9, y0 + 9);
    ctx.lineTo(x0 + 9, y0 + tile - 9);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// Placement ghost
// ---------------------------------------------------------------------------

function drawPlacementGhost(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  path: PathData,
  config: GameConfig,
): void {
  if (!state.placingType || !state.hoverCell) return;
  const { col, row } = state.hoverCell;
  const { cols, rows, tile } = config.grid;
  const def = config.towers[state.placingType as TowerTypeId];
  const stats = def.levels[0];
  const x = (col + 0.5) * tile;
  const y = (row + 0.5) * tile;

  const inBounds = col >= 0 && col < cols && row >= 0 && row < rows;
  const valid =
    inBounds &&
    !path.pathCells.has(cellKey(col, row)) &&
    !state.towers.some((t) => t.col === col && t.row === row) &&
    state.money >= def.cost;

  const color = valid ? "#4ade80" : "#ef4444";

  // Range preview.
  ctx.beginPath();
  ctx.arc(x, y, stats.range, 0, TAU);
  ctx.fillStyle = withAlpha(color, 0.08);
  ctx.fill();
  ctx.strokeStyle = withAlpha(color, 0.5);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Corner brackets marking the target cell.
  ctx.strokeStyle = withAlpha(color, 0.9);
  ctx.lineWidth = 2;
  const inset = 3;
  const arm = 9;
  const x0 = col * tile;
  const y0 = row * tile;
  ctx.beginPath();
  ctx.moveTo(x0 + inset, y0 + inset + arm);
  ctx.lineTo(x0 + inset, y0 + inset);
  ctx.lineTo(x0 + inset + arm, y0 + inset);
  ctx.moveTo(x0 + tile - inset - arm, y0 + inset);
  ctx.lineTo(x0 + tile - inset, y0 + inset);
  ctx.lineTo(x0 + tile - inset, y0 + inset + arm);
  ctx.moveTo(x0 + tile - inset, y0 + tile - inset - arm);
  ctx.lineTo(x0 + tile - inset, y0 + tile - inset);
  ctx.lineTo(x0 + tile - inset - arm, y0 + tile - inset);
  ctx.moveTo(x0 + inset + arm, y0 + tile - inset);
  ctx.lineTo(x0 + inset, y0 + tile - inset);
  ctx.lineTo(x0 + inset, y0 + tile - inset - arm);
  ctx.stroke();

  // Ghost tower: the real tower art, translucent.
  ctx.globalAlpha = 0.55;
  drawTowerBody(ctx, x, y, state.placingType as TowerTypeId, 1, def, tile * 0.37, 0);
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Geometry + color helpers
// ---------------------------------------------------------------------------

/** Traces a regular polygon path (call fill/stroke afterwards). */
function polygonPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  sides: number,
  rotation: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i / sides) * TAU;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function parseHex(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return null;
  return { r, g, b };
}

/** Lighten (amt > 0) or darken (amt < 0) a hex color. */
function shade(hex: string, amt: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const target = amt > 0 ? 255 : 0;
  const f = Math.min(1, Math.abs(amt));
  const mix = (c: number) => Math.round(c + (target - c) * f);
  return `rgb(${mix(rgb.r)}, ${mix(rgb.g)}, ${mix(rgb.b)})`;
}

function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return `rgba(226, 232, 240, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Math.max(0, Math.min(1, alpha))})`;
}