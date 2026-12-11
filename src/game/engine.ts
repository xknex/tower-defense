/**
 * The game engine — pure TypeScript, no React, no DOM.
 *
 * Owns all mutable game state and advances the simulation with
 * `update(deltaSeconds)`. The React layer only reads immutable UI snapshots
 * (`getUiState()`) and issues commands (`placeTower`, `startWave`, ...).
 * Commands never throw: invalid input returns `{ ok: false, reason }` so the
 * game loop can never be crashed by bad user input or state transitions.
 */

import { DEFAULT_CONFIG } from "./config";
import { buildPath, cellKey, pointAtDistance, type PathData } from "./path";
import type {
  Cell,
  CommandResult,
  Enemy,
  EnemyTypeId,
  GameConfig,
  GameEvent,
  GameState,
  Phase,
  SelectedTowerInfo,
  SpawnEntry,
  StageDef,
  Tower,
  TowerStats,
  TowerTypeId,
  UiState,
  Vec,
} from "./types";

export type { GameState };

/** Small lead-in delay before the first enemy of a wave spawns. */
const WAVE_LEAD_IN_SECONDS = 0.5;

let nextEntityId = 1;

export class GameEngine {
  private readonly config: GameConfig;
  private path: PathData;
  private state: GameState;
  private readonly onEvent?: (event: GameEvent) => void;

  /**
   * @param overrides Partial config override (used by tests to build tiny
   *   scenarios). Top-level keys replace the defaults entirely.
   * @param onEvent Optional listener for game events (shots, kills, wave
   *   transitions...). Used by the React layer to play sound effects.
   *   Listeners must not throw; the engine guards against it anyway.
   */
  constructor(overrides: Partial<GameConfig> = {}, onEvent?: (event: GameEvent) => void) {
    this.config = { ...DEFAULT_CONFIG, ...overrides };
    this.onEvent = onEvent;
    this.path = buildPath(this.config.stages[0].pathWaypoints, this.config.grid);
    this.state = this.createInitialState();
  }

  /** Announce an event to the presentation layer. Never throws. */
  private emit(event: GameEvent): void {
    if (!this.onEvent) return;
    try {
      this.onEvent(event);
    } catch {
      // Presentation (e.g. audio) must never crash the simulation.
    }
  }

  /** The stage currently being played. */
  private currentStage(): StageDef {
    return this.config.stages[this.state.stageIndex];
  }

  /**
   * Switch to `stageIndex`: rebuild the path and reset per-stage state.
   * Fresh lives/money, no towers — every stage is a different map that
   * starts from scratch.
   */
  private loadStage(stageIndex: number): void {
    const s = this.state;
    s.stageIndex = stageIndex;
    this.path = buildPath(this.currentStage().pathWaypoints, this.config.grid);
    const stage = this.currentStage();
    s.lives = stage.start.lives;
    s.money = stage.start.money;
    s.wave = 0;
    s.waveInProgress = false;
    s.spawnQueue = [];
    s.spawnTimer = 0;
    s.enemies = [];
    s.towers = [];
    s.effects = [];
    s.selectedTowerId = null;
    s.placingType = null;
    s.hoverCell = null;
    s.kills = 0;
    s.leaked = 0;
  }

  private createInitialState(): GameState {
    const stage = this.config.stages[0];
    return {
      phase: "ready",
      stageIndex: 0,
      lives: stage.start.lives,
      money: stage.start.money,
      wave: 0,
      waveInProgress: false,
      spawnQueue: [],
      spawnTimer: 0,
      enemies: [],
      towers: [],
      effects: [],
      selectedTowerId: null,
      placingType: null,
      hoverCell: null,
      kills: 0,
      leaked: 0,
    };
  }

  // -------------------------------------------------------------------------
  // Phase control
  // -------------------------------------------------------------------------

  /** Start the game from the ready screen. */
  start(): CommandResult {
    if (this.state.phase !== "ready") return { ok: false, reason: "wrong-phase" };
    this.state.phase = "running";
    return { ok: true };
  }

  /** Pause a running game (no-op in other phases). */
  pause(): CommandResult {
    if (this.state.phase !== "running") return { ok: false, reason: "wrong-phase" };
    this.state.phase = "paused";
    return { ok: true };
  }

  resume(): CommandResult {
    if (this.state.phase !== "paused") return { ok: false, reason: "wrong-phase" };
    this.state.phase = "running";
    return { ok: true };
  }

  togglePause(): CommandResult {
    if (this.state.phase === "running") return this.pause();
    if (this.state.phase === "paused") return this.resume();
    return { ok: false, reason: "wrong-phase" };
  }

  /** Reset to stage 1 and start it immediately (restart option). */
  restart(): void {
    this.state = this.createInitialState();
    this.loadStage(0); // rebuild the stage-1 path
    this.state.phase = "running";
  }

  /** Advance to the next stage (only valid from the stage-clear phase). */
  nextStage(): CommandResult {
    if (this.state.phase !== "stage-clear") {
      return { ok: false, reason: "wrong-phase" };
    }
    this.loadStage(this.state.stageIndex + 1);
    this.state.phase = "running";
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Waves
  // -------------------------------------------------------------------------

  /** Start the next wave. Fails safely if one is already running, the game
   *  hasn't started, or all waves are done. */
  startWave(): CommandResult {
    const s = this.state;
    if (s.phase !== "running") {
      return { ok: false, reason: s.phase === "ready" ? "not-started" : "wrong-phase" };
    }
    if (s.waveInProgress) return { ok: false, reason: "wave-in-progress" };
    const stage = this.currentStage();
    if (s.wave >= stage.waves.length) return { ok: false, reason: "no-waves-left" };

    const def = stage.waves[s.wave];
    s.wave += 1;

    s.spawnQueue = [];
    for (const group of def.groups) {
      for (let i = 0; i < group.count; i++) {
        s.spawnQueue.push({ typeId: group.typeId, hpMultiplier: def.hpMultiplier, gap: group.gap });
      }
    }
    s.waveInProgress = true;
    s.spawnTimer = WAVE_LEAD_IN_SECONDS;
    this.emit({ type: "waveStart", wave: s.wave });
    return { ok: true };
  }

  /** Spawn an enemy immediately. Used by the wave spawner and by tests. */
  spawnEnemy(typeId: EnemyTypeId, hpMultiplier: number): void {
    const def = this.config.enemies[typeId];
    const hp = Math.max(1, Math.round(def.hp * hpMultiplier));
    this.state.enemies.push({
      id: nextEntityId++,
      typeId,
      hp,
      maxHp: hp,
      speed: def.speed,
      reward: def.reward,
      leakCost: def.leakCost,
      radius: def.radius,
      color: def.color,
      dist: 0,
      pos: { ...this.path.points[0] },
      slowFactor: 1,
      slowTimer: 0,
    });
    if (typeId === "boss") this.emit({ type: "bossSpawn" });
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  /**
   * Advance the simulation by `dt` seconds. Safe to call in any phase:
   * non-running phases are no-ops, and bad delta values are ignored/clamped.
   */
  update(dt: number): void {
    const s = this.state;
    if (s.phase !== "running") return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, this.config.maxDeltaSeconds);

    this.updateSpawning(step);
    this.updateEnemies(step);
    this.updateTowers(step);
    this.sweepDeaths();
    this.updateEffects(step);
    this.checkWaveComplete();
  }

  private updateSpawning(dt: number): void {
    const s = this.state;
    if (!s.waveInProgress || s.spawnQueue.length === 0) return;

    s.spawnTimer -= dt;
    // Guard keeps a pathological config from looping forever.
    let guard = 0;
    while (s.spawnQueue.length > 0 && s.spawnTimer <= 0 && guard++ < 1000) {
      const entry = s.spawnQueue.shift()!;
      this.spawnEnemy(entry.typeId, entry.hpMultiplier);
      if (s.spawnQueue.length > 0) s.spawnTimer += s.spawnQueue[0].gap;
    }
  }

  private updateEnemies(dt: number): void {
    const s = this.state;
    if (s.enemies.length === 0) return;

    const leaked: Enemy[] = [];
    for (const enemy of s.enemies) {
      if (enemy.slowTimer > 0) {
        enemy.slowTimer -= dt;
        if (enemy.slowTimer <= 0) {
          enemy.slowTimer = 0;
          enemy.slowFactor = 1;
        }
      }
      // Delta-time movement: speed is frame-rate independent.
      enemy.dist += enemy.speed * enemy.slowFactor * dt;
      enemy.pos = pointAtDistance(this.path, enemy.dist);
      if (enemy.dist >= this.path.totalLength) leaked.push(enemy);
    }

    if (leaked.length === 0) return;

    const leakedIds = new Set(leaked.map((e) => e.id));
    s.enemies = s.enemies.filter((e) => !leakedIds.has(e.id));
    for (const enemy of leaked) {
      s.lives = Math.max(0, s.lives - enemy.leakCost);
      s.leaked += 1;
      this.emit({ type: "leak", enemyType: enemy.typeId });
    }
    if (s.lives <= 0) {
      // Lose state: stop spawning and freeze the (lost) simulation.
      s.phase = "lost";
      s.waveInProgress = false;
      s.spawnQueue = [];
      this.emit({ type: "lost" });
    }
  }

  private updateTowers(dt: number): void {
    const s = this.state;
    for (const tower of s.towers) {
      tower.cooldown -= dt;
      if (tower.cooldown > 0) continue;

      const stats = this.towerStats(tower);
      const target = this.findTarget(tower.pos, stats.range);
      if (!target) {
        tower.cooldown = 0; // stay ready: fires the moment an enemy enters range
        continue;
      }
      this.fire(tower, stats, target);
      tower.cooldown = stats.fireInterval;
    }
  }

  /** Stats for a tower's current level (clamped for safety). */
  towerStats(tower: Tower): TowerStats {
    const def = this.config.towers[tower.typeId];
    const idx = Math.min(Math.max(tower.level, 1), def.levels.length) - 1;
    return def.levels[idx];
  }

  /**
   * Targeting: the enemy furthest along the path within range ("first"
   * targeting — the classic tower defense rule).
   */
  private findTarget(pos: Vec, range: number): Enemy | null {
    let best: Enemy | null = null;
    for (const enemy of this.state.enemies) {
      if (enemy.hp <= 0) continue;
      const dx = enemy.pos.x - pos.x;
      const dy = enemy.pos.y - pos.y;
      if (dx * dx + dy * dy > range * range) continue;
      if (!best || enemy.dist > best.dist) best = enemy;
    }
    return best;
  }

  /** Apply a shot: direct damage, optional splash, optional slow, visuals. */
  private fire(tower: Tower, stats: TowerStats, target: Enemy): void {
    const s = this.state;
    const def = this.config.towers[tower.typeId];

    this.emit({ type: "shoot", towerType: tower.typeId });
    this.damageEnemy(target, stats.damage);

    if (stats.splashRadius !== undefined) {
      const r2 = stats.splashRadius * stats.splashRadius;
      for (const enemy of s.enemies) {
        if (enemy.id === target.id || enemy.hp <= 0) continue;
        const dx = enemy.pos.x - target.pos.x;
        const dy = enemy.pos.y - target.pos.y;
        if (dx * dx + dy * dy <= r2) this.damageEnemy(enemy, stats.damage);
      }
      s.effects.push({
        kind: "blast",
        ttl: 0.3,
        maxTtl: 0.3,
        to: { ...target.pos },
        radius: stats.splashRadius,
        color: "#fbbf24",
      });
    }

    if (stats.slowFactor !== undefined && stats.slowDuration !== undefined) {
      target.slowFactor = stats.slowFactor;
      target.slowTimer = Math.max(target.slowTimer, stats.slowDuration);
    }

    s.effects.push({
      kind: "shot",
      ttl: 0.12,
      maxTtl: 0.12,
      from: { ...tower.pos },
      to: { ...target.pos },
      color: def.color,
    });
  }

  private damageEnemy(enemy: Enemy, amount: number): void {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    if (enemy.hp < 0) enemy.hp = 0;
  }

  /** Remove dead enemies, pay rewards, spawn pop visuals. */
  private sweepDeaths(): void {
    const s = this.state;
    const dead = s.enemies.filter((e) => e.hp <= 0);
    if (dead.length === 0) return;

    const deadIds = new Set(dead.map((e) => e.id));
    s.enemies = s.enemies.filter((e) => !deadIds.has(e.id));
    for (const enemy of dead) {
      s.money += enemy.reward;
      s.kills += 1;
      this.emit({ type: "kill", enemyType: enemy.typeId });
      s.effects.push({
        kind: "pop",
        ttl: 0.25,
        maxTtl: 0.25,
        to: { ...enemy.pos },
        radius: enemy.radius + 6,
        color: enemy.color,
      });
    }
  }

  private updateEffects(dt: number): void {
    const s = this.state;
    if (s.effects.length === 0) return;
    for (const effect of s.effects) effect.ttl -= dt;
    s.effects = s.effects.filter((e) => e.ttl > 0);
  }

  /** Wave ends when the queue is empty and no enemies remain. */
  private checkWaveComplete(): void {
    const s = this.state;
    if (!s.waveInProgress) return;
    if (s.spawnQueue.length > 0 || s.enemies.length > 0) return;

    s.waveInProgress = false;
    const { waveClearBonusBase, waveClearBonusPerWave } = this.config.economy;
    s.money += waveClearBonusBase + waveClearBonusPerWave * s.wave;
    this.emit({ type: "waveClear", wave: s.wave });
    if (s.wave >= this.currentStage().waves.length) {
      // Stage finished: advance to the next stage, or win the game.
      s.phase = s.stageIndex < this.config.stages.length - 1 ? "stage-clear" : "won";
      if (s.phase === "stage-clear") this.emit({ type: "stageClear" });
      else this.emit({ type: "won" });
    }
  }

  // -------------------------------------------------------------------------
  // Player commands (all fail safely, never throw)
  // -------------------------------------------------------------------------

  /** Select a tower type for placement (null cancels). */
  setPlacing(typeId: TowerTypeId | null): void {
    this.state.placingType = typeId;
    if (typeId !== null) this.state.selectedTowerId = null;
  }

  /** Track the hovered grid cell (for range preview / placement ghost). */
  setHover(cell: Cell | null): void {
    this.state.hoverCell = cell;
  }

  /** Click a cell: place the selected tower type, or select/deselect a tower. */
  clickCell(col: number, row: number): CommandResult {
    const s = this.state;
    if (s.placingType) return this.placeTower(s.placingType, col, row);
    const tower = this.towerAt(col, row);
    s.selectedTowerId = tower ? tower.id : null;
    return { ok: true };
  }

  towerAt(col: number, row: number): Tower | null {
    return this.state.towers.find((t) => t.col === col && t.row === row) ?? null;
  }

  placeTower(typeId: TowerTypeId, col: number, row: number): CommandResult {
    const s = this.state;
    if (s.phase !== "running") {
      return { ok: false, reason: s.phase === "ready" ? "not-started" : "wrong-phase" };
    }
    const { cols, rows, tile } = this.config.grid;
    if (col < 0 || col >= cols || row < 0 || row >= rows) {
      return { ok: false, reason: "out-of-bounds" };
    }
    const def = this.config.towers[typeId];
    if (!def) return { ok: false, reason: "not-found" };
    if (this.path.pathCells.has(cellKey(col, row))) {
      this.flashInvalid(col, row);
      return { ok: false, reason: "on-path" };
    }
    if (this.towerAt(col, row)) {
      this.flashInvalid(col, row);
      return { ok: false, reason: "occupied" };
    }
    if (s.money < def.cost) return { ok: false, reason: "insufficient-funds" };

    s.money -= def.cost;
    s.towers.push({
      id: nextEntityId++,
      typeId,
      level: 1,
      col,
      row,
      pos: { x: (col + 0.5) * tile, y: (row + 0.5) * tile },
      invested: def.cost,
      cooldown: 0,
    });
    s.placingType = null; // one placement per selection; pick again to place more
    this.emit({ type: "build", towerType: typeId });
    return { ok: true };
  }

  upgradeTower(id: number): CommandResult {
    const s = this.state;
    if (s.phase !== "running") {
      return { ok: false, reason: s.phase === "ready" ? "not-started" : "wrong-phase" };
    }
    const tower = s.towers.find((t) => t.id === id);
    if (!tower) return { ok: false, reason: "not-found" };

    const def = this.config.towers[tower.typeId];
    if (tower.level >= def.levels.length) return { ok: false, reason: "max-level" };
    const cost = def.upgradeCosts[tower.level - 1];
    if (s.money < cost) return { ok: false, reason: "insufficient-funds" };

    s.money -= cost;
    tower.level += 1;
    tower.invested += cost;
    this.emit({ type: "upgrade" });
    return { ok: true };
  }

  sellTower(id: number): CommandResult {
    const s = this.state;
    if (s.phase !== "running") {
      return { ok: false, reason: s.phase === "ready" ? "not-started" : "wrong-phase" };
    }
    const idx = s.towers.findIndex((t) => t.id === id);
    if (idx === -1) return { ok: false, reason: "not-found" };

    const refund = Math.floor(s.towers[idx].invested * this.config.economy.sellRefundRatio);
    s.money += refund;
    s.towers.splice(idx, 1);
    if (s.selectedTowerId === id) s.selectedTowerId = null;
    this.emit({ type: "sell" });
    return { ok: true };
  }

  /** Red flash on an invalid build cell (purely cosmetic feedback). */
  private flashInvalid(col: number, row: number): void {
    this.state.effects.push({ kind: "invalid", ttl: 0.35, maxTtl: 0.35, col, row });
    this.emit({ type: "invalid" });
  }

  // -------------------------------------------------------------------------
  // Accessors
  // -------------------------------------------------------------------------

  getState(): GameState {
    return this.state;
  }

  getPath(): PathData {
    return this.path;
  }

  getConfig(): GameConfig {
    return this.config;
  }

  /** Immutable snapshot for the React UI (compared each frame for re-renders). */
  getUiState(): UiState {
    const s = this.state;
    const selected =
      s.selectedTowerId !== null
        ? s.towers.find((t) => t.id === s.selectedTowerId) ?? null
        : null;

    let selectedTower: SelectedTowerInfo | null = null;
    if (selected) {
      const def = this.config.towers[selected.typeId];
      selectedTower = {
        id: selected.id,
        typeId: selected.typeId,
        level: selected.level,
        upgradeCost:
          selected.level < def.levels.length ? def.upgradeCosts[selected.level - 1] : null,
        sellValue: Math.floor(selected.invested * this.config.economy.sellRefundRatio),
      };
    }

    const stage = this.currentStage();
    const nextStage = this.config.stages[s.stageIndex + 1] ?? null;

    return {
      phase: s.phase,
      stageIndex: s.stageIndex,
      totalStages: this.config.stages.length,
      stageName: stage.name,
      nextStageName: nextStage ? nextStage.name : null,
      lives: s.lives,
      money: s.money,
      wave: s.wave,
      totalWaves: stage.waves.length,
      waveInProgress: s.waveInProgress,
      kills: s.kills,
      leaked: s.leaked,
      placingType: s.placingType,
      selectedTower,
    };
  }
}