/**
 * RENDERER — draws the whole game board onto a 2D canvas.
 *
 * Rules:
 *  - Pure drawing code: reads engine state, never mutates it, never touches
 *    React or audio.
 *  - All colors come from the palette in config.ts (translated from the
 *    NeonCore concept-art gallery): near-black deck, dark teal plating, cyan
 *    neon path strips drawn with a multi-pass glow, amber/cyan emissive
 *    accents, crimson boss, green/red placement ghosts.
 *  - Only basic canvas primitives are used (rects, arcs, lines, gradients) —
 *    no images, no fonts, no offscreen caches.
 *  - Fail-safe: every draw call is defensive about missing state (a dead
 *    target, an out-of-range projectile) so a stale frame can never throw.
 */

import type { GameConfig } from "./config";
import type { PathGeometry } from "./path";
import { pointAtDistance } from "./path";
import type { Enemy, Effect, GameState, Projectile, Tower, TowerId } from "./types";

export interface HoverInfo {
  col: number;
  row: number;
}

export interface RenderInput {
  state: GameState;
  path: PathGeometry;
  config: GameConfig;
  /** Real-time clock in seconds (wall clock), used for cosmetic pulses that
   *  should keep moving even while the simulation is paused or not started. */
  clock: number;
  /** Tile under the mouse, when the pointer is over the board. */
  hover: HoverInfo | null;
  /** Tower type currently armed for placement (from the tower panel). */
  ghostTower: TowerId | null;
}

export interface Renderer {
  draw(input: RenderInput): void;
}

/* ------------------------------------------------------------------ */
/* Small primitives                                                     */
/* ------------------------------------------------------------------ */

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
  ctx.closePath();
}

function polygon(ctx: CanvasRenderingContext2D, pts: readonly (readonly [number, number])[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** Neon glow stroke: wide halo pass, mid pass, thin near-white core. */
function neonLine(
  ctx: CanvasRenderingContext2D,
  points: readonly (readonly [number, number])[],
  color: string,
  core: string,
  width: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Halo pass.
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 2.6;
  ctx.globalAlpha = 0.18;
  ctx.shadowColor = color;
  ctx.shadowBlur = 18;
  strokePolyline(ctx, points);
  // Mid pass.
  ctx.lineWidth = width;
  ctx.globalAlpha = 0.85;
  ctx.shadowBlur = 8;
  strokePolyline(ctx, points);
  // Near-white core.
  ctx.strokeStyle = core;
  ctx.lineWidth = Math.max(1, width * 0.35);
  ctx.globalAlpha = 0.9;
  ctx.shadowBlur = 0;
  strokePolyline(ctx, points);
  ctx.restore();
}

function strokePolyline(ctx: CanvasRenderingContext2D, points: readonly (readonly [number, number])[]): void {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.stroke();
}

/* ------------------------------------------------------------------ */
/* Board                                                                */
/* ------------------------------------------------------------------ */

function drawBoard(ctx: CanvasRenderingContext2D, input: RenderInput): void {
  const { config, path } = input;
  const { cols, rows, tile } = config.grid;
  const palette = config.palette;

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, cols * tile, rows * tile);

  // Deck plating: faint cell grid with a subtle top-left bevel.
  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    ctx.moveTo(c * tile + 0.5, 0);
    ctx.lineTo(c * tile + 0.5, rows * tile);
  }
  for (let r = 0; r <= rows; r++) {
    ctx.moveTo(0, r * tile + 0.5);
    ctx.lineTo(cols * tile, r * tile + 0.5);
  }
  ctx.stroke();

  // Path cells: darker recessed plating.
  ctx.fillStyle = palette.pathFill;
  for (const key of path.cells) {
    const [c, r] = key.split(",").map(Number);
    ctx.fillRect(c * tile + 1, r * tile + 1, tile - 2, tile - 2);
  }

  // Neon strips along the path centre line (the gallery's signature look).
  const pts = path.points.map((p) => [p.x, p.y] as const);
  neonLine(ctx, pts, palette.pathEdge, palette.pathEdgeCore, 3);

  // Entry marker: red pulse where enemies spawn.
  const entry = path.points[0];
  const pulse = 0.5 + 0.5 * Math.sin(input.clock * 4);
  ctx.save();
  ctx.globalAlpha = 0.35 + 0.4 * pulse;
  ctx.strokeStyle = palette.spawnMarker;
  ctx.lineWidth = 2;
  circle(ctx, entry.x, entry.y, 14 + 4 * pulse);
  ctx.stroke();
  ctx.restore();

  // Exit gate: amber bracket at the end of the path.
  const exit = path.points[path.points.length - 1];
  ctx.save();
  ctx.strokeStyle = palette.exitMarker;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(exit.x - 10, exit.y - 14);
  ctx.lineTo(exit.x + 6, exit.y - 14);
  ctx.moveTo(exit.x - 10, exit.y + 14);
  ctx.lineTo(exit.x + 6, exit.y + 14);
  ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Towers                                                               */
/* ------------------------------------------------------------------ */

/** Draw one tower centered at (cx, cy). Shared body language: dark metal
 *  base plate + colored body + emissive accent, sized for a 52px tile. */
function drawTower(ctx: CanvasRenderingContext2D, tower: Tower, config: GameConfig, ghost = false): void {
  const def = config.towers[tower.type];
  const tile = config.grid.tile;
  const cx = tower.col * tile + tile / 2;
  const cy = tower.row * tile + tile / 2;

  ctx.save();
  if (ghost) ctx.globalAlpha = 0.5;

  // Base plate (all towers share the industrial base).
  ctx.fillStyle = "#1a1d18";
  roundedRect(ctx, cx - 19, cy - 19, 38, 38, 7);
  ctx.fill();
  ctx.strokeStyle = "#0c0e0a";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (tower.type === "pulse") {
    // Box + barrel + disc silhouette; cyan power ring.
    ctx.fillStyle = def.color; // #565b4c
    roundedRect(ctx, cx - 12, cy - 12, 24, 24, 5);
    ctx.fill();
    ctx.fillStyle = "#2c2f27";
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tower.angle);
    ctx.fillRect(6, -4, 16, 8); // barrel
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = def.accent; // cyan #19e6e0
    ctx.shadowColor = def.accent;
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "#7d8372";
    circle(ctx, cx, cy, 5);
    ctx.fill();
  } else if (tower.type === "cannon") {
    // Heavy mortar: wide base, tapered waist, thick short barrel, amber ring.
    ctx.fillStyle = def.color; // #3b3f37
    polygon(ctx, [
      [cx - 14, cy + 12],
      [cx - 9, cy - 6],
      [cx + 9, cy - 6],
      [cx + 14, cy + 12],
    ]);
    ctx.fill();
    ctx.fillStyle = "#232830";
    ctx.fillRect(cx - 8, cy - 12, 16, 8); // waist
    ctx.save();
    ctx.translate(cx, cy - 6);
    ctx.rotate(tower.angle);
    ctx.fillStyle = "#14171c";
    ctx.fillRect(0, -5, 18, 10); // thick barrel
    ctx.fillStyle = def.accent; // amber muzzle ring #ffd24a
    ctx.fillRect(14, -5, 4, 10);
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = def.accent;
    ctx.shadowColor = def.accent;
    ctx.shadowBlur = 6;
    ctx.lineWidth = 1.5;
    circle(ctx, cx, cy - 6, 11);
    ctx.stroke();
    ctx.restore();
  } else if (tower.type === "frost") {
    // Top-heavy "spinning top": octagonal base, tapered waist, wide dish head.
    ctx.fillStyle = def.color; // #232830
    polygon(ctx, [
      [cx - 13, cy + 13],
      [cx - 13, cy + 5],
      [cx - 6, cy - 2],
      [cx + 6, cy - 2],
      [cx + 13, cy + 5],
      [cx + 13, cy + 13],
    ]);
    ctx.fill();
    // Dish head.
    ctx.fillStyle = "#343b45";
    ctx.beginPath();
    ctx.ellipse(cx, cy - 6, 14, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = def.accent; // cyan #19e6f0
    ctx.shadowColor = def.accent;
    ctx.shadowBlur = 10;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 6, 10, 4, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    // Ground aura disc (AOE tell): radial gradient + concentric rings.
    const stats = def.levels[tower.level - 1];
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, stats.range);
    grad.addColorStop(0, "rgba(25, 230, 240, 0.16)");
    grad.addColorStop(1, "rgba(25, 230, 240, 0)");
    ctx.fillStyle = grad;
    circle(ctx, cx, cy, stats.range);
    ctx.fill();
    ctx.save();
    ctx.globalAlpha = ghost ? 0.2 : 0.35;
    ctx.strokeStyle = def.accent;
    ctx.lineWidth = 1;
    circle(ctx, cx, cy, stats.range * 0.66);
    ctx.stroke();
    circle(ctx, cx, cy, stats.range);
    ctx.stroke();
    ctx.restore();
  } else if (tower.type === "barricade") {
    // Wall block across the tile: dark plate, amber hazard stripes, glow edge.
    ctx.fillStyle = def.color; // #3b3f37
    roundedRect(ctx, cx - 20, cy - 14, 40, 28, 5);
    ctx.fill();
    ctx.strokeStyle = "#0c0e0a";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Diagonal hazard stripes, clipped to the block.
    ctx.save();
    roundedRect(ctx, cx - 20, cy - 14, 40, 28, 5);
    ctx.clip();
    ctx.strokeStyle = def.accent; // amber #ffd24a
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
      ctx.moveTo(cx + i * 14 - 14, cy + 20);
      ctx.lineTo(cx + i * 14 + 14, cy - 20);
    }
    ctx.stroke();
    ctx.restore();
    // Glowing edge so it reads as "built", not scenery.
    ctx.save();
    ctx.strokeStyle = def.accent;
    ctx.shadowColor = def.accent;
    ctx.shadowBlur = 8;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.5;
    roundedRect(ctx, cx - 20, cy - 14, 40, 28, 5);
    ctx.stroke();
    ctx.restore();
  } else {
    // rail: tall slender body, long thin barrel, near-white core line.
    ctx.fillStyle = def.color; // #2c2f27
    roundedRect(ctx, cx - 8, cy - 14, 16, 28, 4);
    ctx.fill();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tower.angle);
    ctx.fillStyle = "#14171c";
    ctx.fillRect(4, -2.5, 22, 5); // long thin barrel
    ctx.fillStyle = def.accent; // #7ff7ff core line
    ctx.fillRect(4, -1, 20, 2);
    ctx.restore();
    // Red status indicator (gallery detail).
    ctx.fillStyle = "#e0451c";
    circle(ctx, cx - 5, cy - 9, 2);
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = def.accent;
    ctx.shadowColor = def.accent;
    ctx.shadowBlur = 6;
    ctx.lineWidth = 1.5;
    circle(ctx, cx, cy, 13);
    ctx.stroke();
    ctx.restore();
  }

  // Level pips: small amber dots along the base edge.
  ctx.fillStyle = "#ff8a3c";
  for (let i = 0; i < tower.level; i++) {
    circle(ctx, cx - 8 + i * 8, cy + 16, 2);
    ctx.fill();
  }

  // Structure HP bar (only when damaged), above the block.
  if (def.kind === "structure" && tower.hp != null) {
    const maxHp = def.levels[tower.level - 1].maxHp ?? 0;
    if (maxHp > 0 && tower.hp < maxHp) {
      const frac = Math.max(0, tower.hp / maxHp);
      const w = 36;
      const x = cx - w / 2;
      const y = cy - 22;
      ctx.fillStyle = config.palette.hpBarBg;
      ctx.fillRect(x - 1, y - 1, w + 2, 5);
      ctx.fillStyle =
        frac > 0.5
          ? config.palette.hpBarHigh
          : frac > 0.25
            ? config.palette.hpBarMid
            : config.palette.hpBarLow;
      ctx.fillRect(x, y, w * frac, 3);
    }
  }

  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Enemies                                                              */
/* ------------------------------------------------------------------ */

function drawEnemy(ctx: CanvasRenderingContext2D, enemy: Enemy, input: RenderInput): void {
  const def = input.config.enemies[enemy.type];
  const pos = pointAtDistance(input.path, enemy.dist);
  const slowed = enemy.slowUntil > input.state.time;

  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(pos.angle);

  if (enemy.type === "runner") {
    // Dart silhouette, dark yellow, cyan engine glow at the tail.
    ctx.fillStyle = def.color; // #b8963a
    polygon(ctx, [
      [10, 0],
      [-8, -6],
      [-4, 0],
      [-8, 6],
    ]);
    ctx.fill();
    ctx.fillStyle = def.accent;
    ctx.shadowColor = def.accent;
    ctx.shadowBlur = 6;
    circle(ctx, -7, 0, 2.5);
    ctx.fill();
  } else if (enemy.type === "grunt") {
    // Hexagonal gunmetal body with an orange accent stripe.
    ctx.fillStyle = def.color; // #4a5058
    polygon(ctx, [
      [9, 0],
      [4.5, -8],
      [-4.5, -8],
      [-9, 0],
      [-4.5, 8],
      [4.5, 8],
    ]);
    ctx.fill();
    ctx.fillStyle = def.accent; // #ff8a3c
    ctx.fillRect(-2, -6, 4, 12);
  } else if (enemy.type === "tank") {
    // Tracks + round turret + forward barrel.
    ctx.fillStyle = "#20262e";
    ctx.fillRect(-12, -11, 24, 5); // top track
    ctx.fillRect(-12, 6, 24, 5); // bottom track
    ctx.fillStyle = def.color; // #39424e
    circle(ctx, 0, 0, 9);
    ctx.fill();
    ctx.fillStyle = "#14171c";
    ctx.fillRect(6, -3, 14, 6); // barrel
    ctx.fillStyle = def.accent; // amber turret dot
    circle(ctx, 0, 0, 3.5);
    ctx.fill();
  } else {
    // boss "Warlord": oversized crimson silhouette, spiky top, horns, hot eyes.
    ctx.fillStyle = "#2b0f13"; // shadow underlayer
    circle(ctx, 0, 0, 18);
    ctx.fill();
    ctx.fillStyle = def.color; // #6b1e23
    polygon(ctx, [
      [16, 0],
      [10, -10],
      [12, -16],
      [4, -12],
      [0, -17],
      [-4, -12],
      [-12, -16],
      [-10, -10],
      [-16, 0],
      [-10, 10],
      [0, 14],
      [10, 10],
    ]);
    ctx.fill();
    // Rim light on the upper edge.
    ctx.strokeStyle = "#b2524a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-12, -14);
    ctx.lineTo(0, -16);
    ctx.lineTo(12, -14);
    ctx.stroke();
    // Horns.
    ctx.fillStyle = "#9a5a44";
    polygon(ctx, [
      [10, -8],
      [18, -14],
      [12, -4],
    ]);
    ctx.fill();
    polygon(ctx, [
      [-10, -8],
      [-18, -14],
      [-12, -4],
    ]);
    ctx.fill();
    // Glowing eyes: two hot dots.
    ctx.fillStyle = "#ff5522";
    ctx.shadowColor = "#ff5522";
    ctx.shadowBlur = 8;
    circle(ctx, 5, -4, 2.2);
    ctx.fill();
    circle(ctx, -1, -5, 2.2);
    ctx.fill();
    ctx.fillStyle = "#ffaa33";
    circle(ctx, 5, -4, 1);
    ctx.fill();
    circle(ctx, -1, -5, 1);
    ctx.fill();
  }

  ctx.restore();

  // Slow tint: cyan halo while the frost aura is applied/lingering.
  if (slowed) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = input.config.palette.slowTint;
    ctx.lineWidth = 1.5;
    circle(ctx, pos.x, pos.y, def.radius + 4);
    ctx.stroke();
    ctx.restore();
  }

  // HP bar above the enemy, color-coded by fraction.
  const frac = Math.max(0, enemy.hp / enemy.maxHp);
  if (frac < 1) {
    const w = def.radius * 2.4;
    const x = pos.x - w / 2;
    const y = pos.y - def.radius - 8;
    ctx.fillStyle = input.config.palette.hpBarBg;
    ctx.fillRect(x - 1, y - 1, w + 2, 5);
    ctx.fillStyle =
      frac > 0.5
        ? input.config.palette.hpBarHigh
        : frac > 0.25
          ? input.config.palette.hpBarMid
          : input.config.palette.hpBarLow;
    ctx.fillRect(x, y, w * frac, 3);
  }
}

/* ------------------------------------------------------------------ */
/* Projectiles and effects                                              */
/* ------------------------------------------------------------------ */

function drawProjectile(ctx: CanvasRenderingContext2D, proj: Projectile, config: GameConfig): void {
  const accent = config.towers[proj.towerType].accent;
  ctx.save();
  if (proj.splashRadius > 0) {
    // Plasma blob: orange halo + bright core.
    ctx.fillStyle = accent;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 12;
    circle(ctx, proj.x, proj.y, 5);
    ctx.fill();
    ctx.fillStyle = "#fff6c2";
    circle(ctx, proj.x, proj.y, 2.5);
    ctx.fill();
  } else {
    // Tracer: yellow-cyan dot.
    ctx.fillStyle = accent;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 8;
    circle(ctx, proj.x, proj.y, 3);
    ctx.fill();
    ctx.fillStyle = "#fff6c2";
    circle(ctx, proj.x, proj.y, 1.4);
    ctx.fill();
  }
  ctx.restore();
}

function drawEffect(ctx: CanvasRenderingContext2D, effect: Effect): void {
  const k = Math.max(0, Math.min(1, effect.ttl / effect.maxTtl)); // 1 -> 0
  ctx.save();
  ctx.globalAlpha = k;
  if (effect.kind === "beam" && effect.x2 != null && effect.y2 != null) {
    // Rail beam: cyan halo + near-white core, fading out.
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = effect.color;
    ctx.lineWidth = 3.5;
    ctx.shadowColor = effect.color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(effect.x, effect.y);
    ctx.lineTo(effect.x2, effect.y2);
    ctx.stroke();
    ctx.strokeStyle = "#cfffff";
    ctx.lineWidth = 1.2;
    ctx.shadowBlur = 0;
    ctx.stroke();
  } else if (effect.kind === "spark") {
    ctx.fillStyle = effect.color;
    circle(ctx, effect.x, effect.y, 4 * (1.4 - k));
    ctx.fill();
  } else {
    // splash / death / leak / spawn: expanding ring + inner flash.
    const radius = (effect.radius ?? 20) * (1.25 - 0.6 * k);
    ctx.strokeStyle = effect.color;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = effect.color;
    ctx.shadowBlur = 8;
    circle(ctx, effect.x, effect.y, radius);
    ctx.stroke();
    ctx.globalAlpha = k * 0.5;
    ctx.fillStyle = effect.color;
    circle(ctx, effect.x, effect.y, radius * 0.4);
    ctx.fill();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Hover ghost                                                          */
/* ------------------------------------------------------------------ */

function drawHover(ctx: CanvasRenderingContext2D, input: RenderInput): void {
  const { hover, ghostTower, config, state } = input;
  if (!hover || !ghostTower) return;
  const { cols, rows, tile } = config.grid;
  if (hover.col < 0 || hover.col >= cols || hover.row < 0 || hover.row >= rows) return;

  const def = config.towers[ghostTower];
  const occupied = state.towers.some((t) => t.col === hover.col && t.row === hover.row);
  const onPath = input.path.cells.has(`${hover.col},${hover.row}`);
  // Placement rule: barricades (structures) go ON the path, turrets OFF it.
  const pathRule = def.kind === "structure" ? onPath : !onPath;
  const affordable = state.money >= def.cost;
  const buildable = state.phase === "ready" || state.phase === "running" || state.phase === "paused";
  const valid = !occupied && pathRule && affordable && buildable;

  const x = hover.col * tile;
  const y = hover.row * tile;
  const cx = x + tile / 2;
  const cy = y + tile / 2;

  // Tile highlight.
  ctx.save();
  ctx.fillStyle = valid ? "rgba(57, 255, 138, 0.18)" : "rgba(255, 77, 77, 0.18)";
  ctx.fillRect(x + 2, y + 2, tile - 4, tile - 4);
  ctx.strokeStyle = valid ? config.palette.hoverValid : config.palette.hoverInvalid;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 2.5, y + 2.5, tile - 5, tile - 5);

  // Ghost tower + range preview.
  drawTower(ctx, { id: -1, type: ghostTower, col: hover.col, row: hover.row, level: 1, cooldown: 0, invested: 0, angle: 0, targetId: null }, config, true);
  const stats = def.levels[0];
  if (valid && stats.range > 0) {
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = config.palette.rangeRing;
    ctx.lineWidth = 1.5;
    circle(ctx, cx, cy, stats.range);
    ctx.stroke();
    ctx.fillStyle = config.palette.rangeFill;
    circle(ctx, cx, cy, stats.range);
    ctx.fill();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Selection ring                                                       */
/* ------------------------------------------------------------------ */

function drawSelection(ctx: CanvasRenderingContext2D, input: RenderInput): void {
  const { state, config } = input;
  const tower = state.selectedTowerId != null ? state.towers.find((t) => t.id === state.selectedTowerId) : undefined;
  if (!tower) return;
  const def = config.towers[tower.type];
  const stats = def.levels[tower.level - 1];
  const tile = config.grid.tile;
  const cx = tower.col * tile + tile / 2;
  const cy = tower.row * tile + tile / 2;

  ctx.save();
  ctx.strokeStyle = config.palette.selectedRing;
  ctx.lineWidth = 2;
  circle(ctx, cx, cy, stats.range);
  ctx.stroke();
  ctx.fillStyle = config.palette.rangeFill;
  circle(ctx, cx, cy, stats.range);
  ctx.fill();
  ctx.strokeStyle = config.palette.uiAmber;
  ctx.lineWidth = 2;
  roundedRect(ctx, tower.col * tile + 3, tower.row * tile + 3, tile - 6, tile - 6, 6);
  ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Factory                                                              */
/* ------------------------------------------------------------------ */

export function createRenderer(ctx: CanvasRenderingContext2D): Renderer {
  return {
    draw(input: RenderInput): void {
      ctx.save();
      try {
        drawBoard(ctx, input);
        drawSelection(ctx, input);
        for (const tower of input.state.towers) drawTower(ctx, tower, input.config);
        for (const enemy of input.state.enemies) {
          if (enemy.alive) drawEnemy(ctx, enemy, input);
        }
        for (const proj of input.state.projectiles) drawProjectile(ctx, proj, input.config);
        for (const effect of input.state.effects) drawEffect(ctx, effect);
        drawHover(ctx, input);
      } catch {
        /* A stale frame must never break the loop; skip it. */
      } finally {
        ctx.restore();
      }
    },
  };
}