/**
 * Game balance configuration — the single place to tune the game.
 *
 * Every cost, damage value, health pool, speed, wave definition, path layout
 * and stage progression lives here as clearly labeled, typed objects.
 * Adjusting balance never requires touching engine, renderer or UI code.
 *
 * The game has three stages, played in order. Each stage has its own enemy
 * path and 12 waves; clearing a stage advances to the next with fresh
 * resources (towers do not carry over — every map starts from scratch).
 */

import type { GameConfig, StageDef } from "./types";

// ---------------------------------------------------------------------------
// Stage 1 — "Crossroads"
//
// Vertical zigzag: left-edge entry, winding up and down, right-edge exit.
// The balanced introduction stage.
// ---------------------------------------------------------------------------
const STAGE_CROSSROADS: StageDef = {
  id: "crossroads",
  name: "Crossroads",
  pathWaypoints: [
    [-1, 7], // entry (off-screen, left edge, row 7)
    [3, 7],
    [3, 2],
    [8, 2],
    [8, 11],
    [13, 11],
    [13, 4],
    [17, 4],
    [17, 9],
    [20, 9], // exit (off-screen, right edge, row 9)
  ],
  start: {
    lives: 20,
    money: 120, // enough for two arrow towers, or one cannon + saving
  },
  // 12 waves. HP multipliers escalate difficulty without redefining every
  // enemy. Bosses appear on waves 6 and 12.
  waves: [
    // Wave 1 — gentle introduction
    { groups: [{ typeId: "runner", count: 8, gap: 1.0 }], hpMultiplier: 1.0 },
    // Wave 2 — more runners
    { groups: [{ typeId: "runner", count: 12, gap: 0.85 }], hpMultiplier: 1.0 },
    // Wave 3 — first scouts (fast)
    { groups: [{ typeId: "runner", count: 10, gap: 0.7 }, { typeId: "scout", count: 6, gap: 0.7 }], hpMultiplier: 1.0 },
    // Wave 4 — scout rush
    { groups: [{ typeId: "scout", count: 12, gap: 0.55 }], hpMultiplier: 1.0 },
    // Wave 5 — first brutes (tanky)
    { groups: [{ typeId: "brute", count: 6, gap: 1.4 }, { typeId: "runner", count: 10, gap: 0.7 }], hpMultiplier: 1.0 },
    // Wave 6 — first boss
    { groups: [{ typeId: "runner", count: 12, gap: 0.6 }, { typeId: "boss", count: 1, gap: 1.0 }], hpMultiplier: 1.2 },
    // Wave 7 — faster scouts
    { groups: [{ typeId: "scout", count: 16, gap: 0.45 }], hpMultiplier: 1.3 },
    // Wave 8 — mixed heavy wave
    { groups: [{ typeId: "brute", count: 10, gap: 1.1 }, { typeId: "scout", count: 8, gap: 0.6 }], hpMultiplier: 1.3 },
    // Wave 9 — runner swarm
    { groups: [{ typeId: "runner", count: 20, gap: 0.4 }], hpMultiplier: 1.5 },
    // Wave 10 — heavy mixed wave
    { groups: [{ typeId: "brute", count: 12, gap: 0.9 }, { typeId: "scout", count: 10, gap: 0.55 }], hpMultiplier: 1.5 },
    // Wave 11 — late-game pressure
    { groups: [{ typeId: "scout", count: 20, gap: 0.35 }, { typeId: "brute", count: 6, gap: 1.0 }], hpMultiplier: 1.6 },
    // Wave 12 — finale: two bosses
    { groups: [{ typeId: "boss", count: 2, gap: 6.0 }, { typeId: "brute", count: 10, gap: 0.8 }], hpMultiplier: 1.8 },
  ],
};

// ---------------------------------------------------------------------------
// Stage 2 — "Switchback"
//
// Horizontal boustrophedon: top-left entry, four long horizontal lanes joined
// by short vertical links, mid-right exit. Longer path than stage 1, and the
// waves start harder (stage-1 mid-game levels) from wave 1.
// ---------------------------------------------------------------------------
const STAGE_SWITCHBACK: StageDef = {
  id: "switchback",
  name: "Switchback",
  pathWaypoints: [
    [-1, 2], // entry (off-screen, left edge, row 2)
    [16, 2],
    [16, 5],
    [3, 5],
    [3, 8],
    [16, 8],
    [16, 11],
    [20, 11], // exit (off-screen, right edge, row 11)
  ],
  start: {
    lives: 20,
    money: 120,
  },
  waves: [
    // Wave 1 — stronger opener
    { groups: [{ typeId: "runner", count: 10, gap: 0.9 }], hpMultiplier: 1.15 },
    // Wave 2 — runner press
    { groups: [{ typeId: "runner", count: 14, gap: 0.75 }], hpMultiplier: 1.15 },
    // Wave 3 — mixed first contact
    { groups: [{ typeId: "runner", count: 12, gap: 0.65 }, { typeId: "scout", count: 8, gap: 0.6 }], hpMultiplier: 1.2 },
    // Wave 4 — scout rush
    { groups: [{ typeId: "scout", count: 14, gap: 0.5 }], hpMultiplier: 1.25 },
    // Wave 5 — brutes arrive early
    { groups: [{ typeId: "brute", count: 8, gap: 1.3 }, { typeId: "runner", count: 12, gap: 0.65 }], hpMultiplier: 1.3 },
    // Wave 6 — first boss
    { groups: [{ typeId: "runner", count: 14, gap: 0.55 }, { typeId: "boss", count: 1, gap: 1.0 }], hpMultiplier: 1.4 },
    // Wave 7 — scout swarm
    { groups: [{ typeId: "scout", count: 18, gap: 0.42 }], hpMultiplier: 1.5 },
    // Wave 8 — heavy mixed wave
    { groups: [{ typeId: "brute", count: 12, gap: 1.0 }, { typeId: "scout", count: 10, gap: 0.55 }], hpMultiplier: 1.5 },
    // Wave 9 — runner swarm
    { groups: [{ typeId: "runner", count: 24, gap: 0.35 }], hpMultiplier: 1.7 },
    // Wave 10 — heavy mixed wave
    { groups: [{ typeId: "brute", count: 14, gap: 0.85 }, { typeId: "scout", count: 12, gap: 0.5 }], hpMultiplier: 1.7 },
    // Wave 11 — late-game pressure
    { groups: [{ typeId: "scout", count: 22, gap: 0.32 }, { typeId: "brute", count: 8, gap: 0.9 }], hpMultiplier: 1.9 },
    // Wave 12 — finale: two bosses under escort
    { groups: [{ typeId: "boss", count: 2, gap: 5.5 }, { typeId: "brute", count: 12, gap: 0.75 }], hpMultiplier: 2.1 },
  ],
};

// ---------------------------------------------------------------------------
// Stage 3 — "The Gauntlet"
//
// Long S-curve: bottom-left entry, climbing up and across, top-right exit.
// The longest path and the harshest waves — the final test. Slightly more
// starting money because wave 1 is already harder than stage 2's.
// ---------------------------------------------------------------------------
const STAGE_GAUNTLET: StageDef = {
  id: "gauntlet",
  name: "The Gauntlet",
  pathWaypoints: [
    [-1, 12], // entry (off-screen, left edge, row 12)
    [5, 12],
    [5, 9],
    [18, 9],
    [18, 6],
    [2, 6],
    [2, 3],
    [14, 3],
    [14, 1],
    [20, 1], // exit (off-screen, right edge, row 1)
  ],
  start: {
    lives: 20,
    money: 130,
  },
  waves: [
    // Wave 1 — hard opener
    { groups: [{ typeId: "runner", count: 12, gap: 0.85 }], hpMultiplier: 1.3 },
    // Wave 2 — mixed press
    { groups: [{ typeId: "runner", count: 16, gap: 0.7 }, { typeId: "scout", count: 6, gap: 0.7 }], hpMultiplier: 1.35 },
    // Wave 3 — scout rush
    { groups: [{ typeId: "scout", count: 14, gap: 0.55 }], hpMultiplier: 1.4 },
    // Wave 4 — brutes with escort
    { groups: [{ typeId: "brute", count: 8, gap: 1.2 }, { typeId: "runner", count: 14, gap: 0.6 }], hpMultiplier: 1.45 },
    // Wave 5 — double pressure
    { groups: [{ typeId: "scout", count: 18, gap: 0.45 }, { typeId: "runner", count: 12, gap: 0.55 }], hpMultiplier: 1.5 },
    // Wave 6 — first boss
    { groups: [{ typeId: "brute", count: 10, gap: 1.0 }, { typeId: "boss", count: 1, gap: 1.0 }], hpMultiplier: 1.6 },
    // Wave 7 — runner swarm
    { groups: [{ typeId: "runner", count: 26, gap: 0.35 }], hpMultiplier: 1.7 },
    // Wave 8 — heavy mixed wave
    { groups: [{ typeId: "scout", count: 20, gap: 0.4 }, { typeId: "brute", count: 8, gap: 1.0 }], hpMultiplier: 1.75 },
    // Wave 9 — heavy mixed wave
    { groups: [{ typeId: "brute", count: 14, gap: 0.9 }, { typeId: "scout", count: 12, gap: 0.5 }], hpMultiplier: 1.85 },
    // Wave 10 — mid-finale boss
    { groups: [{ typeId: "boss", count: 1, gap: 1.0 }, { typeId: "runner", count: 16, gap: 0.5 }], hpMultiplier: 1.95 },
    // Wave 11 — late-game pressure
    { groups: [{ typeId: "scout", count: 24, gap: 0.3 }, { typeId: "brute", count: 10, gap: 0.85 }], hpMultiplier: 2.1 },
    // Wave 12 — finale: three bosses under escort
    { groups: [{ typeId: "boss", count: 3, gap: 5.0 }, { typeId: "brute", count: 14, gap: 0.7 }], hpMultiplier: 2.3 },
  ],
};

export const DEFAULT_CONFIG: GameConfig = {
  // -------------------------------------------------------------------------
  // Board
  // -------------------------------------------------------------------------
  grid: {
    cols: 20,
    rows: 14,
    tile: 40, // pixel size of one tile → canvas is 800 × 560
  },

  // -------------------------------------------------------------------------
  // Stages (played in order; each has its own path and 12 waves)
  // -------------------------------------------------------------------------
  stages: [STAGE_CROSSROADS, STAGE_SWITCHBACK, STAGE_GAUNTLET],

  // -------------------------------------------------------------------------
  // Towers
  //
  // Trade-offs:
  //   arrow  — cheap, fast, weak single target
  //   cannon — expensive, slow, heavy area damage
  //   frost  — medium cost, low damage, slows enemies
  // -------------------------------------------------------------------------
  towers: {
    arrow: {
      id: "arrow",
      name: "Arrow Tower",
      cost: 50,
      color: "#60a5fa",
      description: "Fast, cheap single-target fire.",
      levels: [
        { damage: 8, range: 110, fireInterval: 0.5 },
        { damage: 13, range: 125, fireInterval: 0.45 },
        { damage: 20, range: 140, fireInterval: 0.4 },
      ],
      upgradeCosts: [40, 70],
    },
    cannon: {
      id: "cannon",
      name: "Cannon Tower",
      cost: 120,
      color: "#f97316",
      description: "Slow, powerful area damage.",
      levels: [
        { damage: 26, range: 120, fireInterval: 1.7, splashRadius: 55 },
        { damage: 40, range: 130, fireInterval: 1.6, splashRadius: 65 },
        { damage: 60, range: 145, fireInterval: 1.5, splashRadius: 75 },
      ],
      upgradeCosts: [90, 150],
    },
    frost: {
      id: "frost",
      name: "Frost Tower",
      cost: 90,
      color: "#22d3ee",
      description: "Chills enemies, slowing their advance.",
      levels: [
        { damage: 4, range: 105, fireInterval: 0.9, slowFactor: 0.55, slowDuration: 1.4 },
        { damage: 6, range: 115, fireInterval: 0.85, slowFactor: 0.45, slowDuration: 1.6 },
        { damage: 9, range: 130, fireInterval: 0.8, slowFactor: 0.35, slowDuration: 1.8 },
      ],
      upgradeCosts: [60, 100],
    },
  },

  // -------------------------------------------------------------------------
  // Enemies
  // -------------------------------------------------------------------------
  enemies: {
    runner: {
      id: "runner",
      name: "Runner",
      hp: 30,
      speed: 55, // px/s
      reward: 7,
      leakCost: 1,
      radius: 10,
      color: "#e07a5f",
    },
    scout: {
      id: "scout",
      name: "Scout",
      hp: 18,
      speed: 105,
      reward: 8,
      leakCost: 1,
      radius: 8,
      color: "#81b622",
    },
    brute: {
      id: "brute",
      name: "Brute",
      hp: 110,
      speed: 38,
      reward: 18,
      leakCost: 2,
      radius: 13,
      color: "#6a4c93",
    },
    boss: {
      id: "boss",
      name: "Boss",
      hp: 850,
      speed: 30,
      reward: 120,
      leakCost: 5,
      radius: 16,
      color: "#c1121f",
    },
  },

  // -------------------------------------------------------------------------
  // Economy
  // -------------------------------------------------------------------------
  economy: {
    sellRefundRatio: 0.6, // 60% refund of total investment
    waveClearBonusBase: 20,
    waveClearBonusPerWave: 5, // wave N pays 20 + 5·N
  },

  // -------------------------------------------------------------------------
  // Loop safety
  // -------------------------------------------------------------------------
  maxDeltaSeconds: 0.1,
};