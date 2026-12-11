/**
 * GAME CONFIGURATION — the single source of truth for balance, layout, audio
 * and art direction.
 *
 * Tuning guide:
 *  - Balance (tower/enemy/wave/economy numbers) lives in TOWERS, ENEMIES,
 *    WAVES and ECONOMY below. Change numbers here only; no logic needs edits.
 *  - Layout lives in GRID and PATH_WAYPOINTS. PATH_WAYPOINTS are grid cell
 *    coordinates [col, row]; the first entry is the entry point (often on an
 *    edge), the last is the exit. Segments must be axis-aligned.
 *  - Art direction lives in PALETTE (canvas colors) and the UI block of
 *    PALETTE (DOM colors, mirrored into CSS variables by the HUD). The palette
 *    was translated from the NeonCore concept-art gallery: neon-on-dark
 *    (near-black backgrounds, cyan + amber emissive accents, crimson bosses,
 *    industrial panel language, monospace terminal HUD).
 *  - Sound lives in AUDIO below. All sounds are procedural; see audio.ts.
 *
 * Nothing in this module is imported by tests as a fixture — tests build their
 * own configs from these defaults so balance changes are picked up everywhere.
 */

import type {
  AudioSettings,
  EconomyConfig,
  EnemyDef,
  EnemyId,
  GridConfig,
  TowerDef,
  TowerId,
  WaveDef,
} from "./types";

/* ------------------------------------------------------------------ */
/* Board layout                                                          */
/* ------------------------------------------------------------------ */

export const GRID: GridConfig = {
  cols: 16,
  rows: 10,
  tile: 52, // px per tile; board is cols*tile x rows*tile
};

/**
 * Enemy path as a polyline through grid cell centers: [col, row] pairs.
 * Segments must be horizontal or vertical. The first cell is the entry,
 * the last is the exit; both are normally on the board edge so enemies walk
 * in from off-screen and out to the exit gate.
 *
 * Shape: an S-route with two switchbacks — long enough for layered defense,
 * short enough that late-wave bosses still cross in ~1 minute.
 */
export const PATH_WAYPOINTS: readonly (readonly [number, number])[] = [
  [0, 2],
  [4, 2],
  [4, 8],
  [9, 8],
  [9, 4],
  [13, 4],
  [13, 7],
  [15, 7],
];

/** Derived board size in pixels (do not edit directly). */
export const BOARD = {
  width: GRID.cols * GRID.tile,
  height: GRID.rows * GRID.tile,
};

/* ------------------------------------------------------------------ */
/* Towers                                                                */
/* ------------------------------------------------------------------ */

/**
 * Four towers with clear trade-offs:
 *  - pulse:  cheap, fast, weak single target (early-game backbone)
 *  - cannon: slow, heavy, splash damage (crowd control at choke points)
 *  - frost:  no damage, area slow field (force multiplier; pairs with anything)
 *  - rail:   expensive, very long range, slow, huge single-target damage
 *            (boss killer)
 */
export const TOWERS: Record<TowerId, TowerDef> = {
  pulse: {
    id: "pulse",
    name: "Pulse Repeater",
    blurb: "Fast, weak single-target fire. Cheap backbone.",
    kind: "projectile",
    cost: 50,
    color: "#565b4c",
    accent: "#19e6e0",
    levels: [
      { damage: 8, range: 115, fireInterval: 0.45, projectileSpeed: 460 },
      { damage: 12, range: 125, fireInterval: 0.4, projectileSpeed: 480 },
      { damage: 18, range: 135, fireInterval: 0.34, projectileSpeed: 500 },
    ],
    upgradeCosts: [40, 70],
  },
  cannon: {
    id: "cannon",
    name: "Mortar",
    blurb: "Slow heavy shells with splash. Place at choke points.",
    kind: "projectile",
    cost: 120,
    color: "#3b3f37",
    accent: "#ffd24a",
    levels: [
      { damage: 26, range: 130, fireInterval: 1.3, projectileSpeed: 300, splashRadius: 55 },
      { damage: 40, range: 140, fireInterval: 1.15, projectileSpeed: 320, splashRadius: 62 },
      { damage: 60, range: 150, fireInterval: 1.0, projectileSpeed: 340, splashRadius: 70 },
    ],
    upgradeCosts: [90, 150],
  },
  frost: {
    id: "frost",
    name: "Frost Pylon",
    blurb: "Area slow field. No damage — pure force multiplier.",
    kind: "aura",
    cost: 90,
    color: "#232830",
    accent: "#19e6f0",
    levels: [
      { damage: 0, range: 95, fireInterval: 0, slowFactor: 0.55, slowDuration: 0.6 },
      { damage: 0, range: 110, fireInterval: 0, slowFactor: 0.45, slowDuration: 0.7 },
      { damage: 0, range: 125, fireInterval: 0, slowFactor: 0.35, slowDuration: 0.8 },
    ],
    upgradeCosts: [60, 100],
  },
  rail: {
    id: "rail",
    name: "Rail Lance",
    blurb: "Long-range instant beam. Slow but brutal. Boss killer.",
    kind: "hitscan",
    cost: 200,
    color: "#2c2f27",
    accent: "#7ff7ff",
    levels: [
      { damage: 70, range: 260, fireInterval: 1.8 },
      { damage: 110, range: 280, fireInterval: 1.6 },
      { damage: 170, range: 310, fireInterval: 1.4 },
    ],
    upgradeCosts: [140, 240],
  },
};

/* ------------------------------------------------------------------ */
/* Enemies                                                               */
/* ------------------------------------------------------------------ */

/**
 * Speed/health spread:
 *  - runner: fast, fragile (stresses single-target DPS and slow coverage)
 *  - grunt:  baseline foot soldier
 *  - tank:   slow, armored (stresses sustained damage and splash)
 *  - boss:   huge HP, appears in later waves (mid-boss on wave 5, final on 10)
 */
export const ENEMIES: Record<EnemyId, EnemyDef> = {
  runner: { id: "runner", name: "Stinger", hp: 32, speed: 95, reward: 5, radius: 7, color: "#b8963a", accent: "#19e6e0" },
  grunt: { id: "grunt", name: "Skitterer", hp: 70, speed: 62, reward: 8, radius: 9, color: "#4a5058", accent: "#ff8a3c" },
  tank: { id: "tank", name: "Carapace", hp: 340, speed: 38, reward: 22, radius: 12, color: "#39424e", accent: "#ffd24a" },
  boss: { id: "boss", name: "Warlord", hp: 2600, speed: 26, reward: 150, radius: 17, color: "#6b1e23", accent: "#ff5522" },
};

/* ------------------------------------------------------------------ */
/* Waves                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Ten waves, player-started. Difficulty curve:
 *  - waves 1-3 teach one tower type each; easily handled by 2-3 pulse towers
 *  - wave 5 brings a weakened mid-boss (hpMult 0.55) as a DPS check
 *  - waves 6-9 mix tanks + swarms; require splash + slows + upgrades
 *  - wave 10 is the final push: full-HP boss, tank escort, runner swarm
 * hpMult scales every enemy of the wave; rewards are wave-clear bonuses.
 */
export const WAVES: WaveDef[] = [
  { groups: [{ type: "grunt", count: 6, interval: 1.1 }], hpMult: 1.0, reward: 25 },
  { groups: [{ type: "grunt", count: 8, interval: 0.9 }, { type: "runner", count: 4, interval: 0.9 }], hpMult: 1.0, reward: 30 },
  { groups: [{ type: "runner", count: 8, interval: 0.7 }, { type: "grunt", count: 6, interval: 1.0 }], hpMult: 1.0, reward: 35 },
  { groups: [{ type: "grunt", count: 10, interval: 0.85 }, { type: "runner", count: 6, interval: 0.7 }], hpMult: 1.0, reward: 40 },
  { groups: [{ type: "boss", count: 1, interval: 1.0 }, { type: "grunt", count: 8, interval: 0.9 }], hpMult: 0.55, reward: 60 },
  { groups: [{ type: "runner", count: 12, interval: 0.6 }, { type: "grunt", count: 8, interval: 0.9 }], hpMult: 1.0, reward: 65 },
  { groups: [{ type: "tank", count: 6, interval: 1.6 }, { type: "runner", count: 8, interval: 0.6 }], hpMult: 1.0, reward: 75 },
  { groups: [{ type: "grunt", count: 14, interval: 0.7 }, { type: "tank", count: 4, interval: 1.8 }, { type: "runner", count: 8, interval: 0.55 }], hpMult: 1.0, reward: 85 },
  { groups: [{ type: "tank", count: 8, interval: 1.4 }, { type: "runner", count: 12, interval: 0.5 }], hpMult: 1.15, reward: 100 },
  { groups: [{ type: "boss", count: 1, interval: 1.0 }, { type: "tank", count: 6, interval: 1.5 }, { type: "runner", count: 14, interval: 0.5 }], hpMult: 1.2, reward: 120 },
];

/* ------------------------------------------------------------------ */
/* Economy                                                               */
/* ------------------------------------------------------------------ */

export const ECONOMY: EconomyConfig = {
  startMoney: 130, // buys 2 pulse towers + change, or 1 cannon + 1 pulse
  startLives: 20, // every leaked enemy costs exactly one life
  sellRefund: 0.6, // 60% of total invested returned on sell
};

/* ------------------------------------------------------------------ */
/* Art direction (palette)                                              */
/* ------------------------------------------------------------------ */

/**
 * Canvas colors. Translated from the NeonCore concept-art gallery
 * (http://dockerb0x.lan:8085/): near-black backgrounds, dark teal-gray deck
 * plating, cyan neon path strips, amber/orange emissive accents, crimson
 * bosses, green/red placement ghosts, monospace terminal HUD.
 * Tuning the look means editing only this object.
 */
export const PALETTE = {
  /* Board */
  background: "#0a0c12",
  gridLine: "#161b26",
  tileBevel: "#1d2431",
  pathFill: "#141a24",
  pathEdge: "#19e6e0", // neon cyan strips along the path
  pathEdgeCore: "#cfffff",
  spawnMarker: "#ff4d4d", // red pulse where enemies enter
  exitMarker: "#ff8a3c", // amber gate at the exit
  /* Feedback */
  hoverValid: "#39ff8a", // green ghost / valid tile
  hoverInvalid: "#ff4d4d", // red ghost / invalid tile
  rangeRing: "rgba(25, 230, 224, 0.4)",
  rangeFill: "rgba(25, 230, 224, 0.06)",
  selectedRing: "rgba(255, 138, 60, 0.5)",
  slowTint: "#7ff7ff",
  /* Enemy HP bars */
  hpBarBg: "#0a0c12",
  hpBarHigh: "#39ff8a",
  hpBarMid: "#ff8a3c",
  hpBarLow: "#ff4d4d",
  /* HUD (mirrored into CSS variables by the React layer) */
  uiPanel: "#12141a",
  uiPanelRaised: "#15171e",
  uiBorder: "#2a2e35",
  uiText: "#e8f0f2",
  uiMuted: "#8a93a3",
  uiCyan: "#19e6e0",
  uiAmber: "#ff8a3c",
  uiRed: "#ff4d4d",
  uiGreen: "#39ff8a",
} as const;

/* ------------------------------------------------------------------ */
/* Audio                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Procedural sound settings. Every cue is synthesised at runtime (oscillator
 * sweeps or filtered noise bursts — see audio.ts). Frequencies sweep from
 * `freqFrom` to `freqTo` over `duration` seconds; noise sounds are shaped by
 * `noiseCutoff`. Gain is pre-master (master volume is AUDIO.volume).
 */
export const AUDIO: AudioSettings = {
  volume: 0.5, // master volume 0..1 — set to 0 to silence everything
  muted: false, // start unmuted; HUD toggle controls it at runtime
  throttle: 0.05, // min seconds between repeats of the same sound
  sounds: {
    towerPlace: { waveform: "square", freqFrom: 320, freqTo: 560, duration: 0.09, gain: 0.35 },
    towerFirePulse: { waveform: "square", freqFrom: 880, freqTo: 220, duration: 0.07, gain: 0.16 },
    towerFireCannon: { noise: true, freqFrom: 0, freqTo: 0, duration: 0.22, gain: 0.45, noiseCutoff: 500 },
    towerFireRail: { waveform: "sawtooth", freqFrom: 1400, freqTo: 180, duration: 0.16, gain: 0.22 },
    enemyDeath: { noise: true, freqFrom: 0, freqTo: 0, duration: 0.12, gain: 0.3, noiseCutoff: 1400 },
    lifeLost: { waveform: "sawtooth", freqFrom: 300, freqTo: 90, duration: 0.4, gain: 0.35 },
    upgrade: { waveform: "square", freqFrom: 420, freqTo: 840, duration: 0.12, gain: 0.3 },
    sell: { waveform: "square", freqFrom: 600, freqTo: 240, duration: 0.1, gain: 0.28 },
    waveStart: { waveform: "triangle", freqFrom: 220, freqTo: 440, duration: 0.25, gain: 0.3 },
    invalid: { waveform: "square", freqFrom: 160, freqTo: 110, duration: 0.12, gain: 0.3 },
    win: { waveform: "triangle", freqFrom: 330, freqTo: 990, duration: 0.6, gain: 0.35 },
    lose: { waveform: "sawtooth", freqFrom: 330, freqTo: 80, duration: 0.7, gain: 0.35 },
  },
};

/* ------------------------------------------------------------------ */
/* Aggregate                                                             */
/* ------------------------------------------------------------------ */

export interface GameConfig {
  grid: GridConfig;
  pathWaypoints: readonly (readonly [number, number])[];
  towers: Record<TowerId, TowerDef>;
  enemies: Record<EnemyId, EnemyDef>;
  waves: WaveDef[];
  economy: EconomyConfig;
  palette: typeof PALETTE;
  audio: AudioSettings;
}

/** Default configuration handed to the engine and renderer. Pass a different
 *  object to GameEngine/createRenderer for testing or alternate tuning. */
export const GAME_CONFIG: GameConfig = {
  grid: GRID,
  pathWaypoints: PATH_WAYPOINTS,
  towers: TOWERS,
  enemies: ENEMIES,
  waves: WAVES,
  economy: ECONOMY,
  palette: PALETTE,
  audio: AUDIO,
};