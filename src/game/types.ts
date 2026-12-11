/**
 * Shared type definitions for the tower defense game.
 *
 * Everything here is pure data-shape declarations. No module imports anything
 * from React, the DOM, or Web Audio, so the type layer stays usable from the
 * engine, the renderer, the audio module and the UI alike.
 */

/* ------------------------------------------------------------------ */
/* Content identifiers                                                  */
/* ------------------------------------------------------------------ */

/** Tower types. Extend by adding an entry to TOWERS in config.ts. */
export type TowerId = "pulse" | "cannon" | "frost" | "rail" | "barricade";

/** Enemy types. Extend by adding an entry to ENEMIES in config.ts. */
export type EnemyId = "runner" | "grunt" | "tank" | "boss";

/**
 * Game phases:
 *  - ready      initial state, intro overlay shown, building allowed
 *  - running    normal play (waves may or may not be active)
 *  - paused     simulation frozen, overlay shown
 *  - stageClear all waves of the current stage survived; overlay + CONTINUE
 *  - lost       lives reached zero (the only end state — the game is endless)
 */
export type GamePhase = "ready" | "running" | "paused" | "stageClear" | "lost";

/**
 * How a tower deals damage:
 *  - projectile  fires a travelling shot (pulse, cannon)
 *  - hitscan     instant beam to the target (rail)
 *  - aura        passive field effect, no shots (frost)
 *  - structure   passive block-and-fight wall (barricade): never targets,
 *                never fires; enemies stop at it and deal damage to it
 */
export type TowerKind = "projectile" | "hitscan" | "aura" | "structure";

/* ------------------------------------------------------------------ */
/* Configuration shapes (filled in by config.ts)                        */
/* ------------------------------------------------------------------ */

export interface Vec {
  x: number;
  y: number;
}

/** Grid geometry. */
export interface GridConfig {
  cols: number;
  rows: number;
  /** Tile size in pixels. */
  tile: number;
}

/** Per-level stats of one tower. Levels are listed explicitly so balance is
 *  easy to read and tune without multipliers. */
export interface TowerLevelStats {
  /** Damage per shot/impact. 0 for pure support towers. */
  damage: number;
  /** Targeting radius in pixels (from tower centre). */
  range: number;
  /** Seconds between shots (ignored for aura towers). */
  fireInterval: number;
  /** Projectile travel speed in px/s (projectile towers only). */
  projectileSpeed?: number;
  /** Splash radius in px around the impact point (cannon). */
  splashRadius?: number;
  /** Speed multiplier applied to slowed enemies (0.55 = 45% slower). */
  slowFactor?: number;
  /** Seconds a slow lingers after an enemy leaves the aura. */
  slowDuration?: number;
  /** Structure hit points at this level (structures only). */
  maxHp?: number;
  /** Damage reflected back to attackers per second (structures only). */
  thorns?: number;
}

export interface TowerDef {
  id: TowerId;
  name: string;
  /** Short UI description of the trade-off. */
  blurb: string;
  kind: TowerKind;
  /** Placement cost. */
  cost: number;
  /** Body color (canvas). */
  color: string;
  /** Emissive accent color (canvas). */
  accent: string;
  /** Level 1..3 stats, in order. */
  levels: TowerLevelStats[];
  /** Cost to upgrade from level 1->2 and 2->3. */
  upgradeCosts: [number, number];
}

export interface EnemyDef {
  id: EnemyId;
  name: string;
  /** Base hit points (scaled per wave by the wave's hpMult). */
  hp: number;
  /** Movement speed along the path in px/s. */
  speed: number;
  /** Credits awarded on kill. */
  reward: number;
  /** Damage per second dealt to structures (barricades) while blocked. */
  attack: number;
  /** Draw radius in px; also used for projectile impact tests. */
  radius: number;
  color: string;
  accent: string;
}

/** One spawn group inside a wave: `count` enemies of `type`, `interval` s apart. */
export interface WaveGroup {
  type: EnemyId;
  count: number;
  interval: number;
}

export interface WaveDef {
  groups: WaveGroup[];
  /** HP multiplier applied to every enemy of this wave (1 = base HP). */
  hpMult: number;
  /** Credits bonus awarded when the wave is cleared. */
  reward: number;
}

export interface EconomyConfig {
  startMoney: number;
  startLives: number;
  /** Fraction of a tower's total invested cost returned when selling. */
  sellRefund: number;
}

/** Endless-stage scaling knobs (see STAGES in config.ts). */
export interface StagesConfig {
  /** Size of the deterministic path pool; stage s uses pool[(s-1) % size]. */
  pathPoolSize: number;
  /** Enemy HP multiplier base per stage: hp * hpScaleBase^(stage-1). */
  hpScaleBase: number;
  /** Enemy speed multiplier base per stage (capped by speedScaleCap). */
  speedScaleBase: number;
  /** Hard cap on the speed multiplier. */
  speedScaleCap: number;
  /** Extra enemies per spawn group, per stage (capped by countBonusCap). */
  countBonusPerStage: number;
  /** Cap on the per-group count bonus. */
  countBonusCap: number;
  /** Kill/wave reward growth per stage: rewards *= 1 + x*(stage-1). */
  rewardScalePerStage: number;
  /** Score for clearing stage s: stageClearBonus * s. */
  stageClearBonus: number;
}

/** Score rules (see SCORING in config.ts). */
export interface ScoringConfig {
  /** Breach penalty = enemy reward * breachPenaltyMult (score floors at 0). */
  breachPenaltyMult: number;
}

/** Hull repair rules (see REPAIR in config.ts). */
export interface RepairConfig {
  /** Credits for the first repair purchase of a stage. */
  baseCost: number;
  /** Credits added to the cost of every further repair purchase (per stage). */
  costStep: number;
}

/* ------------------------------------------------------------------ */
/* Runtime entities (owned by the engine)                               */
/* ------------------------------------------------------------------ */

export interface Enemy {
  id: number;
  type: EnemyId;
  hp: number;
  maxHp: number;
  /** Distance travelled along the path polyline, in px. */
  dist: number;
  /** Engine time until which the slow effect lingers. */
  slowUntil: number;
  /** Current speed multiplier (1 = unslowed). Recomputed every frame. */
  slowFactor: number;
  alive: boolean;
}

export interface Tower {
  id: number;
  type: TowerId;
  col: number;
  row: number;
  /** 1-based level. */
  level: number;
  /** Seconds until the tower may fire again (<= 0 when ready). */
  cooldown: number;
  /** Total credits sunk into this tower (base cost + upgrades), for refunds. */
  invested: number;
  /** Barrel angle in radians, for rendering. */
  angle: number;
  /** Id of the current target, for rendering. */
  targetId: number | null;
  /** Current hit points (structures only; undefined for other towers). */
  hp?: number;
}

export interface Projectile {
  id: number;
  x: number;
  y: number;
  targetId: number;
  speed: number;
  damage: number;
  /** 0 = single target; > 0 = splash radius in px around the impact point. */
  splashRadius: number;
  towerType: TowerId;
}

/** One spawn group of an active wave: what is left to spawn and the timer. */
export interface SpawnGroup {
  type: EnemyId;
  remaining: number;
  /** Seconds until the next spawn of this group (counts down). */
  timer: number;
  interval: number;
}

/** The complete mutable simulation state, owned by GameEngine. */
export interface GameState {
  phase: GamePhase;
  /** Current stage (1-based). Endless: stages repeat with escalating difficulty. */
  stage: number;
  money: number;
  lives: number;
  /** Cross-stage score: kills and wave/stage clears add, breaches deduct. */
  score: number;
  /** Waves started so far in the current stage (1-based; 0 before the first). */
  wave: number;
  waveActive: boolean;
  enemies: Enemy[];
  towers: Tower[];
  projectiles: Projectile[];
  effects: Effect[];
  spawnGroups: SpawnGroup[];
  selectedTowerId: number | null;
  message: HudMessage | null;
  messageTtl: number;
  /** Accumulated engine time in seconds (drives slow linger deadlines). */
  time: number;
  kills: number;
  /** Hull repair purchases made this stage (drives the escalating cost). */
  repairs: number;
}

export type EffectKind = "splash" | "spark" | "death" | "beam" | "leak" | "spawn";

/** Short-lived cosmetic effect. Pure data; the renderer draws it, the engine
 *  ages it. Never gameplay-relevant. */
export interface Effect {
  id: number;
  kind: EffectKind;
  x: number;
  y: number;
  /** Beam endpoint (beam effects only). */
  x2?: number;
  y2?: number;
  /** Ring radius target (splash/death/leak effects). */
  radius?: number;
  ttl: number;
  maxTtl: number;
  color: string;
}

/* ------------------------------------------------------------------ */
/* Events and HUD                                                       */
/* ------------------------------------------------------------------ */

export type InvalidReason =
  | "outOfBounds"
  | "onPath"
  | "offPath"
  | "occupied"
  | "insufficientFunds"
  | "wrongPhase";

/**
 * Every state change the UI/audio layer may react to. The engine never plays
 * sounds itself; it only emits these events (dependency inversion: game logic
 * does not depend on the audio implementation).
 */
export type GameEvent =
  | { type: "towerPlaced"; towerType: TowerId }
  | { type: "towerUpgraded"; towerType: TowerId; level: number }
  | { type: "towerSold" }
  | { type: "towerFired"; towerType: TowerId }
  | { type: "enemyDied"; enemyType: EnemyId; reward: number }
  | { type: "lifeLost"; livesLeft: number }
  | { type: "hullRepaired"; repaired: number; cost: number; hullLeft: number }
  | { type: "waveStarted"; wave: number }
  | { type: "waveCleared"; wave: number; bonus: number }
  | { type: "stageCleared"; stage: number; bonus: number }
  | { type: "barricadeDestroyed" }
  | { type: "invalid"; reason: InvalidReason }
  | { type: "lost" };

export interface HudMessage {
  text: string;
  kind: "error" | "info";
}

/** Immutable snapshot the React HUD renders. Rebuilt on every HUD-relevant
 *  change so React never reads mutable engine state directly. */
export interface HudData {
  phase: GamePhase;
  stage: number;
  money: number;
  lives: number;
  score: number;
  /** Waves started so far in the current stage (1-based; 0 before the first). */
  wave: number;
  waveTotal: number;
  waveActive: boolean;
  kills: number;
  /** Selected tower details, or null when nothing is selected. */
  selected: {
    id: number;
    type: TowerId;
    level: number;
    /** null when already at max level. */
    upgradeCost: number | null;
    sellValue: number;
    damage: number;
    range: number;
    /** Set for structures (barricades) instead of damage/range readouts. */
    structure: { hp: number; maxHp: number; thorns: number } | null;
  } | null;
  message: HudMessage | null;
  /** Whether building/upgrading is allowed in the current phase. */
  canBuild: boolean;
  /** Credits required for the next hull repair purchase this stage. */
  repairCost: number;
}

/* ------------------------------------------------------------------ */
/* Audio                                                                */
/* ------------------------------------------------------------------ */

/** Procedural sound names. One entry per required cue in config.ts AUDIO. */
export type SoundName =
  | "towerPlace"
  | "towerFirePulse"
  | "towerFireCannon"
  | "towerFireRail"
  | "enemyDeath"
  | "lifeLost"
  | "upgrade"
  | "sell"
  | "waveStart"
  | "invalid"
  | "stageClear"
  | "barricadeDestroyed"
  | "repair"
  | "lose";

/** Declarative description of one procedural sound. */
export interface SoundSpec {
  /** "noise" uses a filtered noise buffer; otherwise an oscillator sweep. */
  noise?: boolean;
  waveform?: OscillatorType;
  freqFrom: number;
  freqTo: number;
  /** Duration in seconds. */
  duration: number;
  /** Peak linear gain before the master volume. */
  gain: number;
  /** Lowpass cutoff for noise sounds. */
  noiseCutoff?: number;
}

export interface AudioSettings {
  /** Master volume 0..1. */
  volume: number;
  /** Initial mute state. */
  muted: boolean;
  /** Minimum seconds between two plays of the same sound (spam throttle). */
  throttle: number;
  sounds: Record<SoundName, SoundSpec>;
}