/**
 * Shared type definitions for the tower defense game.
 *
 * This module contains only types — no runtime logic — so it can be imported
 * by the game engine, the renderer and the React UI without circular imports.
 */

/**
 * High-level game states. The engine transitions between them; the UI reacts.
 * `stage-clear` is the intermission between stages: the player continues to
 * the next stage with fresh resources.
 */
export type Phase = "ready" | "running" | "paused" | "stage-clear" | "won" | "lost";

/** Tower kinds. Balance values live in `config.ts`. */
export type TowerTypeId = "arrow" | "cannon" | "frost";

/** Enemy kinds. Balance values live in `config.ts`. */
export type EnemyTypeId = "runner" | "scout" | "brute" | "boss";

/** A 2D point in canvas pixels. */
export interface Vec {
  x: number;
  y: number;
}

/** A grid cell. */
export interface Cell {
  col: number;
  row: number;
}

/**
 * Combat stats for one tower level.
 *
 * `splashRadius` and `slowFactor`/`slowDuration` are optional because only
 * certain tower types use them (cannon = area damage, frost = slowing).
 */
export interface TowerStats {
  /** Damage per shot (single target; splash towers also hit nearby enemies). */
  damage: number;
  /** Targeting/attack range in pixels. */
  range: number;
  /** Seconds between shots. */
  fireInterval: number;
  /** Area-of-effect radius in pixels (cannon). Damage is applied to all
   *  enemies within this radius of the impact point. */
  splashRadius?: number;
  /** Speed multiplier applied to hit enemies while slowed (< 1 = slower). */
  slowFactor?: number;
  /** Duration of the slow effect in seconds. */
  slowDuration?: number;
}

/** Static definition of a tower type: cost, per-level stats, upgrade costs. */
export interface TowerDef {
  id: TowerTypeId;
  name: string;
  /** Placement cost in money. */
  cost: number;
  /** Base color used for rendering. */
  color: string;
  /** Short description shown in the tower selection panel. */
  description: string;
  /** Stats per level, index 0 = level 1. */
  levels: TowerStats[];
  /** Upgrade cost from level i to level i+1, index 0 = level 1 → 2. */
  upgradeCosts: number[];
}

/** Static definition of an enemy type. */
export interface EnemyDef {
  id: EnemyTypeId;
  name: string;
  /** Base hit points (multiplied by the wave's `hpMultiplier`). */
  hp: number;
  /** Base movement speed in pixels per second. */
  speed: number;
  /** Money granted when defeated. */
  reward: number;
  /** Lives lost if this enemy reaches the exit. */
  leakCost: number;
  /** Draw radius in pixels. */
  radius: number;
  color: string;
}

/** One group of enemies inside a wave: `count` enemies of `typeId`,
 *  spawned `gap` seconds apart. Groups spawn sequentially. */
export interface WaveGroup {
  typeId: EnemyTypeId;
  count: number;
  /** Seconds between spawns within this group. */
  gap: number;
}

/** A complete wave definition. */
export interface WaveDef {
  groups: WaveGroup[];
  /** HP multiplier applied to every enemy in this wave (escalation lever). */
  hpMultiplier: number;
}

/**
 * One stage (map): its own enemy path, its own 12 waves and its own starting
 * resources. Stages are played in order; clearing a stage's last wave
 * advances to the next stage with fresh resources — towers do not carry
 * over, because every stage is a different map.
 */
export interface StageDef {
  /** Stable identifier (used by tests and debugging). */
  id: string;
  /** Display name shown in the HUD and overlays. */
  name: string;
  /**
   * Path waypoints in grid coordinates. The first waypoint is the entry
   * (may be off-grid) and the last is the exit (may be off-grid).
   * Segments must be axis-aligned (only the column or only the row changes).
   */
  pathWaypoints: ReadonlyArray<readonly [number, number]>;
  /** Starting resources for this stage (fresh start — nothing carries over). */
  start: { lives: number; money: number };
  /** Waves in spawn order. Clearing the last one finishes the stage. */
  waves: ReadonlyArray<WaveDef>;
}

/** All tunable game balance values. See `config.ts` for the defaults. */
export interface GameConfig {
  /** Board dimensions in tiles and tile size in pixels. */
  grid: { cols: number; rows: number; tile: number };
  /** Stages in play order. Each stage has its own path and 12 waves. */
  stages: ReadonlyArray<StageDef>;
  towers: Record<TowerTypeId, TowerDef>;
  enemies: Record<EnemyTypeId, EnemyDef>;
  economy: {
    /** Fraction of a tower's total investment refunded when selling. */
    sellRefundRatio: number;
    /** Money granted after clearing wave N: base + perWave * N. */
    waveClearBonusBase: number;
    waveClearBonusPerWave: number;
  };
  /** Maximum seconds of game time simulated per frame. Clamping delta time
   *  prevents a "spiral of death" after the tab is backgrounded. */
  maxDeltaSeconds: number;
}

// ---------------------------------------------------------------------------
// Runtime entities (mutated by the engine each tick)
// ---------------------------------------------------------------------------

export interface Enemy {
  id: number;
  typeId: EnemyTypeId;
  hp: number;
  maxHp: number;
  /** Base speed in px/s (before slow effects). */
  speed: number;
  reward: number;
  leakCost: number;
  radius: number;
  color: string;
  /** Distance travelled along the path polyline, in pixels. */
  dist: number;
  /** Current position, recomputed every tick from `dist`. */
  pos: Vec;
  /** Active speed multiplier (1 = not slowed). */
  slowFactor: number;
  /** Seconds of slow effect remaining. */
  slowTimer: number;
}

export interface Tower {
  id: number;
  typeId: TowerTypeId;
  /** 1-based level. */
  level: number;
  col: number;
  row: number;
  /** Cell center in canvas pixels. */
  pos: Vec;
  /** Total money invested (cost + upgrades); drives the sell refund. */
  invested: number;
  /** Seconds until the tower may fire again. */
  cooldown: number;
}

/** Cosmetic, non-gameplay visuals (shot tracers, explosions, death pops,
 *  invalid-placement flashes). They never affect simulation results. */
export type EffectKind = "shot" | "blast" | "pop" | "invalid";

export interface Effect {
  kind: EffectKind;
  /** Seconds remaining; the effect is removed when it reaches 0. */
  ttl: number;
  maxTtl: number;
  from?: Vec;
  to?: Vec;
  col?: number;
  row?: number;
  radius?: number;
  color?: string;
}

/** A queued enemy spawn produced from a wave definition. */
export interface SpawnEntry {
  typeId: EnemyTypeId;
  hpMultiplier: number;
  /** Delay before this entry spawns, in seconds. */
  gap: number;
}

/** Full mutable engine state. Treat as read-only outside the engine. */
export interface GameState {
  phase: Phase;
  /** Index of the current stage in `config.stages` (0-based). */
  stageIndex: number;
  lives: number;
  money: number;
  /** Number of waves started so far in the current stage (1-based; 0 before
   *  the first wave). */
  wave: number;
  waveInProgress: boolean;
  spawnQueue: SpawnEntry[];
  spawnTimer: number;
  enemies: Enemy[];
  towers: Tower[];
  effects: Effect[];
  selectedTowerId: number | null;
  placingType: TowerTypeId | null;
  hoverCell: Cell | null;
  kills: number;
  leaked: number;
}

// ---------------------------------------------------------------------------
// UI-facing snapshots and command results
// ---------------------------------------------------------------------------

/** Read-only summary of the currently selected placed tower, for the UI. */
export interface SelectedTowerInfo {
  id: number;
  typeId: TowerTypeId;
  /** 1-based level. */
  level: number;
  /** Cost of the next upgrade, or `null` when already at max level. */
  upgradeCost: number | null;
  /** Money refunded if sold right now. */
  sellValue: number;
}

/** Immutable snapshot of everything the React UI needs. Compared field by
 *  field each frame so React only re-renders when something visible changed. */
export interface UiState {
  phase: Phase;
  /** Index of the current stage (0-based) and how many stages exist. */
  stageIndex: number;
  totalStages: number;
  /** Display name of the current stage. */
  stageName: string;
  /** Display name of the next stage, or `null` on the last stage. */
  nextStageName: string | null;
  lives: number;
  money: number;
  /** Number of waves started so far in the current stage (0 before wave 1). */
  wave: number;
  totalWaves: number;
  waveInProgress: boolean;
  kills: number;
  leaked: number;
  /** Tower type currently selected for placement, if any. */
  placingType: TowerTypeId | null;
  selectedTower: SelectedTowerInfo | null;
}

/** Why a command was rejected. Mapped to human-readable text by the UI. */
export type FailReason =
  | "not-started"
  | "wrong-phase"
  | "out-of-bounds"
  | "on-path"
  | "occupied"
  | "insufficient-funds"
  | "max-level"
  | "not-found"
  | "wave-in-progress"
  | "no-waves-left";

/** Result of a player command. Commands never throw — they return this. */
export interface CommandResult {
  ok: boolean;
  reason?: FailReason;
}

// ---------------------------------------------------------------------------
// Engine events
// ---------------------------------------------------------------------------

/**
 * Things the engine announces while simulating, so the presentation layer
 * can react (sound effects today). Pure data: the engine never touches
 * audio or the DOM, and listeners must never throw (the engine guards).
 */
export type GameEvent =
  | { type: "shoot"; towerType: TowerTypeId }
  | { type: "kill"; enemyType: EnemyTypeId }
  | { type: "leak"; enemyType: EnemyTypeId }
  | { type: "bossSpawn" }
  | { type: "waveStart"; wave: number }
  | { type: "waveClear"; wave: number }
  | { type: "stageClear" }
  | { type: "won" }
  | { type: "lost" }
  | { type: "build"; towerType: TowerTypeId }
  | { type: "upgrade" }
  | { type: "sell" }
  | { type: "invalid" };