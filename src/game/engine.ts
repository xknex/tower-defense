/**
 * GAME ENGINE — all simulation logic.
 *
 * Design rules this module follows:
 *  - Pure logic: no React, no DOM, no Web Audio, no canvas. The engine only
 *    mutates its own state and RETURNS GameEvents; the UI layer decides what
 *    to draw, play or show. This keeps game logic independent of rendering
 *    and of the audio implementation.
 *  - Deterministic and frame-rate independent: movement is `dist += speed*Dt`
 *    along a precomputed polyline, so any sequence of delta times covering the
 *    same total duration produces the same result (within one integration
 *    step of rounding, which tests verify).
 *  - Fail-safe: every action validates its preconditions and returns an
 *    `invalid` event instead of throwing or corrupting state. Unexpected
 *    transitions (e.g. starting a wave while paused, upgrading with no
 *    selection) are no-ops with feedback, never crashes.
 */

import { GAME_CONFIG, type GameConfig } from "./config";
import {
  buildPath,
  buildPathPool,
  cellKey,
  pointAtDistance,
  waypointsForStage,
  type PathGeometry,
  type WaypointList,
} from "./path";
import type {
  Effect,
  EffectKind,
  Enemy,
  EnemyId,
  GameEvent,
  GameState,
  GamePhase,
  HudData,
  HudMessage,
  InvalidReason,
  Projectile,
  Tower,
  TowerId,
} from "./types";

/** Cap on simultaneous cosmetic effects (oldest are dropped). */
const MAX_EFFECTS = 120;
/** Message lifetime in seconds. */
const MESSAGE_TTL = 2.5;
/** Initial delay before the first spawn of a wave. */
const FIRST_SPAWN_DELAY = 0.2;
/** Maximum simulation step. Guards against huge deltas after tab switches. */
const MAX_STEP = 0.1;

export class GameEngine {
  private readonly config: GameConfig;
  /** Deterministic path pool; stage s uses pool[(s-1) % pool.length]. */
  private readonly pathPool: readonly WaypointList[];
  /** The current stage's path geometry (rebuilt on every stage change). */
  private path: PathGeometry;
  /** cellKey -> walking-order index of that path cell (rebuilt with the path). */
  private pathCellIndex: Map<string, number>;
  private state: GameState;
  private nextId = 1;
  private listeners: Array<() => void> = [];
  private lastHudSignature = "";

  constructor(config: GameConfig = GAME_CONFIG) {
    this.config = config;
    this.pathPool = buildPathPool(config.stages.pathPoolSize, config.grid, config.pathWaypoints);
    this.path = buildPath(waypointsForStage(1, this.pathPool), config.grid.tile);
    this.pathCellIndex = this.buildCellIndex(this.path);
    this.state = this.freshState("ready");
  }

  /* ---------------------------------------------------------------- */
  /* Accessors                                                          */
  /* ---------------------------------------------------------------- */

  /** Live state object. Tests read it directly; the UI should use getHudData. */
  getState(): GameState {
    return this.state;
  }

  getPath(): PathGeometry {
    return this.path;
  }

  getConfig(): GameConfig {
    return this.config;
  }

  /** Subscribe to HUD-relevant changes. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  /** Immutable snapshot for React rendering. */
  getHudData(): HudData {
    const s = this.state;
    const tower = s.selectedTowerId != null ? s.towers.find((t) => t.id === s.selectedTowerId) : undefined;
    let selected: HudData["selected"] = null;
    if (tower) {
      const def = this.config.towers[tower.type];
      const stats = def.levels[tower.level - 1];
      selected = {
        id: tower.id,
        type: tower.type,
        level: tower.level,
        upgradeCost: tower.level < def.levels.length ? def.upgradeCosts[tower.level - 1] : null,
        sellValue: Math.floor(tower.invested * this.config.economy.sellRefund),
        damage: stats.damage,
        range: stats.range,
        structure:
          def.kind === "structure"
            ? { hp: tower.hp ?? 0, maxHp: stats.maxHp ?? 0, thorns: stats.thorns ?? 0 }
            : null,
      };
    }
    return {
      phase: s.phase,
      stage: s.stage,
      money: s.money,
      lives: s.lives,
      score: s.score,
      wave: s.wave,
      waveTotal: this.config.waves.length,
      waveActive: s.waveActive,
      kills: s.kills,
      selected,
      message: s.message,
      canBuild: s.phase === "ready" || s.phase === "running" || s.phase === "paused",
      repairCost: this.repairCost(),
    };
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle actions                                                  */
  /* ---------------------------------------------------------------- */

  /** ready -> running (the intro "Start" button). */
  start(): GameEvent[] {
    if (this.state.phase !== "ready") return [];
    this.state.phase = "running";
    this.syncHud();
    return [];
  }

  /** running <-> paused. Any other phase: safe no-op. */
  togglePause(): GameEvent[] {
    if (this.state.phase === "running") this.state.phase = "paused";
    else if (this.state.phase === "paused") this.state.phase = "running";
    else return [];
    this.syncHud();
    return [];
  }

  /** Reset to a fresh game, immediately playable (phase running, wave 0). */
  restart(): GameEvent[] {
    this.state = this.freshState("running");
    this.syncHud();
    return [];
  }

  /**
   * stageClear -> running (the overlay's CONTINUE button). The next stage
   * starts on a fresh board: wave 0, lives restored, no structures carried
   * over. Credits, score and the kill counter carry across stages.
   */
  continueStage(): GameEvent[] {
    const s = this.state;
    if (s.phase !== "stageClear") return [];
    const nextStage = s.stage + 1;
    this.path = buildPath(waypointsForStage(nextStage, this.pathPool), this.config.grid.tile);
    this.pathCellIndex = this.buildCellIndex(this.path);
    this.state = this.freshState("running", {
      stage: nextStage,
      money: s.money,
      score: s.score,
      kills: s.kills,
    });
    this.setMessage(`Stage ${nextStage} — hold the line`, "info");
    this.syncHud();
    return [];
  }

  /**
   * Begin the next wave. Only allowed while running, between waves, with
   * waves remaining. Any misuse is a safe no-op (with feedback), never a
   * crash or a double-start.
   */
  startWave(): GameEvent[] {
    const events: GameEvent[] = [];
    const s = this.state;
    if (s.phase !== "running") {
      this.raiseInvalid("wrongPhase", events);
      return this.finish(events);
    }
    if (s.waveActive) {
      this.setMessage("A wave is already in progress", "info");
      this.syncHud();
      return events;
    }
    if (s.wave >= this.config.waves.length) {
      this.setMessage("No waves left", "info");
      this.syncHud();
      return events;
    }
    s.wave += 1;
    const def = this.config.waves[s.wave - 1];
    const bonus = this.stageCountBonus();
    s.spawnGroups = def.groups.map((g) => ({
      type: g.type,
      remaining: g.count + bonus,
      timer: FIRST_SPAWN_DELAY,
      interval: g.interval,
    }));
    s.waveActive = true;
    events.push({ type: "waveStarted", wave: s.wave });
    this.setMessage(`Wave ${s.wave} incoming`, "info");
    return this.finish(events);
  }

  /* ---------------------------------------------------------------- */
  /* Build / economy actions                                            */
  /* ---------------------------------------------------------------- */

  /**
   * Place a tower on a grid cell. Validates phase, bounds, path rules
   * (barricades on the path, turrets off it), duplicate towers and funds;
   * every failure emits an `invalid` event with a reason and a HUD message,
   * and leaves state untouched.
   */
  placeTower(type: TowerId, col: number, row: number): GameEvent[] {
    const events: GameEvent[] = [];
    const s = this.state;
    const def = this.config.towers[type];
    if (!def) {
      this.raiseInvalid("wrongPhase", events);
      return this.finish(events);
    }
    if (!this.canBuildNow()) {
      this.raiseInvalid("wrongPhase", events);
      return this.finish(events);
    }
    if (col < 0 || col >= this.config.grid.cols || row < 0 || row >= this.config.grid.rows) {
      this.raiseInvalid("outOfBounds", events);
      return this.finish(events);
    }
    const onPath = this.path.cells.has(cellKey(col, row));
    if (onPath && def.kind !== "structure") {
      // Turrets may not stand on the enemy path; only barricades may.
      this.raiseInvalid("offPath", events);
      return this.finish(events);
    }
    if (!onPath && def.kind === "structure") {
      this.raiseInvalid("onPath", events);
      return this.finish(events);
    }
    if (s.towers.some((t) => t.col === col && t.row === row)) {
      this.raiseInvalid("occupied", events);
      return this.finish(events);
    }
    if (s.money < def.cost) {
      this.raiseInvalid("insufficientFunds", events);
      return this.finish(events);
    }
    s.money -= def.cost;
    const tower: Tower = {
      id: this.nextId++,
      type,
      col,
      row,
      level: 1,
      cooldown: 0,
      invested: def.cost,
      angle: 0,
      targetId: null,
    };
    if (def.kind === "structure") tower.hp = def.levels[0].maxHp ?? 0;
    s.towers.push(tower);
    events.push({ type: "towerPlaced", towerType: type });
    this.setMessage(`${def.name} deployed`, "info");
    return this.finish(events);
  }

  /** Click a tile: select the tower on it (if any) or clear the selection. */
  clickTile(col: number, row: number): GameEvent[] {
    const tower = this.state.towers.find((t) => t.col === col && t.row === row);
    this.state.selectedTowerId = tower ? tower.id : null;
    this.syncHud();
    return [];
  }

  /** Upgrade the selected tower (max level 3). Fail-safe like placeTower. */
  upgradeSelected(): GameEvent[] {
    const events: GameEvent[] = [];
    const s = this.state;
    const tower = s.selectedTowerId != null ? s.towers.find((t) => t.id === s.selectedTowerId) : undefined;
    if (!tower) {
      this.setMessage("No tower selected", "info");
      this.syncHud();
      return events;
    }
    if (!this.canBuildNow()) {
      this.raiseInvalid("wrongPhase", events);
      return this.finish(events);
    }
    const def = this.config.towers[tower.type];
    if (tower.level >= def.levels.length) {
      this.setMessage(`${def.name} is already at max level`, "info");
      this.syncHud();
      return events;
    }
    const cost = def.upgradeCosts[tower.level - 1];
    if (s.money < cost) {
      this.raiseInvalid("insufficientFunds", events);
      return this.finish(events);
    }
    s.money -= cost;
    tower.level += 1;
    tower.invested += cost;
    if (def.kind === "structure") {
      // Upgrading a barricade restores it to the new level's full HP.
      tower.hp = def.levels[tower.level - 1].maxHp ?? tower.hp;
    }
    events.push({ type: "towerUpgraded", towerType: tower.type, level: tower.level });
    this.setMessage(`${def.name} upgraded to level ${tower.level}`, "info");
    return this.finish(events);
  }

  /** Sell the selected tower for a partial refund of everything invested. */
  sellSelected(): GameEvent[] {
    const events: GameEvent[] = [];
    const s = this.state;
    const tower = s.selectedTowerId != null ? s.towers.find((t) => t.id === s.selectedTowerId) : undefined;
    if (!tower) {
      this.setMessage("No tower selected", "info");
      this.syncHud();
      return events;
    }
    if (!this.canBuildNow()) {
      this.raiseInvalid("wrongPhase", events);
      return this.finish(events);
    }
    const refund = Math.floor(tower.invested * this.config.economy.sellRefund);
    s.money += refund;
    s.towers = s.towers.filter((t) => t.id !== tower.id);
    s.selectedTowerId = null;
    events.push({ type: "towerSold" });
    this.setMessage(`Sold ${this.config.towers[tower.type].name} for ${refund}`, "info");
    return this.finish(events);
  }

  /** Credits required for the next hull repair purchase this stage. */
  private repairCost(): number {
    const r = this.config.repair;
    return r.baseCost + r.costStep * this.state.repairs;
  }

  /**
   * Repair the hull: one purchase restores ALL damaged hull (every enemy that
   * reached the exit was a hull breach). Each purchase this stage costs more
   * than the last. Fail-safe like the build actions: invalid states emit
   * feedback, never throw.
   */
  repairHull(): GameEvent[] {
    const events: GameEvent[] = [];
    const s = this.state;
    if (!this.canBuildNow()) {
      this.raiseInvalid("wrongPhase", events);
      return this.finish(events);
    }
    if (s.lives >= this.config.economy.startLives) {
      this.setMessage("Hull is already at full integrity", "info");
      this.syncHud();
      return events;
    }
    const cost = this.repairCost();
    if (s.money < cost) {
      this.raiseInvalid("insufficientFunds", events);
      return this.finish(events);
    }
    const repaired = this.config.economy.startLives - s.lives;
    s.money -= cost;
    s.lives = this.config.economy.startLives;
    s.repairs += 1;
    events.push({ type: "hullRepaired", repaired, cost, hullLeft: s.lives });
    this.setMessage(`Hull repaired +${repaired} (-${cost}cr)`, "info");
    return this.finish(events);
  }

  /* ---------------------------------------------------------------- */
  /* Simulation step                                                    */
  /* ---------------------------------------------------------------- */

  /**
   * Advance the simulation by `dt` seconds and return the events produced.
   * Invalid deltas (NaN, negative) and non-running phases are ignored, so a
   * broken timer can never corrupt state or crash the loop.
   */
  update(dt: number): GameEvent[] {
    const events: GameEvent[] = [];
    if (!Number.isFinite(dt) || dt <= 0) return events;
    if (this.state.phase !== "running") return events;

    const step = Math.min(dt, MAX_STEP);
    this.state.time += step;

    this.spawnStep(step, events);
    this.applyAuras();
    this.moveEnemies(step, events);
    this.towerStep(step, events);
    this.projectileStep(step, events);
    this.resolveDeaths(events);
    this.checkWaveEnd(events);
    this.ageEffects(step);
    this.ageMessage(step);

    this.syncHud();
    return events;
  }

  /* ---------------------------------------------------------------- */
  /* Internals                                                          */
  /* ---------------------------------------------------------------- */

  private freshState(
    phase: GamePhase,
    carry?: { stage: number; money: number; score: number; kills: number },
  ): GameState {
    return {
      phase,
      stage: carry?.stage ?? 1,
      money: carry?.money ?? this.config.economy.startMoney,
      lives: this.config.economy.startLives,
      score: carry?.score ?? 0,
      wave: 0,
      waveActive: false,
      enemies: [],
      towers: [],
      projectiles: [],
      effects: [],
      spawnGroups: [],
      selectedTowerId: null,
      message: null,
      messageTtl: 0,
      time: 0,
      kills: carry?.kills ?? 0,
      repairs: 0,
    };
  }

  /** cellKey -> walking-order index, for barricade blocking lookups. */
  private buildCellIndex(path: PathGeometry): Map<string, number> {
    const index = new Map<string, number>();
    path.cellsOrdered.forEach((key, i) => index.set(key, i));
    return index;
  }

  /* ---- endless-stage scaling (see STAGES in config.ts) ---- */

  /** Enemy HP multiplier for the current stage. */
  private stageHpMult(): number {
    return Math.pow(this.config.stages.hpScaleBase, this.state.stage - 1);
  }

  /** Enemy speed multiplier for the current stage (hard-capped). */
  private stageSpeedMult(): number {
    const st = this.config.stages;
    return Math.min(st.speedScaleCap, Math.pow(st.speedScaleBase, this.state.stage - 1));
  }

  /** Kill/wave reward multiplier for the current stage. */
  private stageRewardMult(): number {
    return 1 + this.config.stages.rewardScalePerStage * (this.state.stage - 1);
  }

  /** Extra enemies per spawn group for the current stage (capped). */
  private stageCountBonus(): number {
    const st = this.config.stages;
    return Math.min(st.countBonusCap, st.countBonusPerStage * (this.state.stage - 1));
  }

  private canBuildNow(): boolean {
    const p = this.state.phase;
    return p === "ready" || p === "running" || p === "paused";
  }

  private towerCenter(tower: Tower): { x: number; y: number } {
    const tile = this.config.grid.tile;
    return { x: tower.col * tile + tile / 2, y: tower.row * tile + tile / 2 };
  }

  private spawnStep(step: number, events: GameEvent[]): void {
    for (const group of this.state.spawnGroups) {
      if (group.remaining <= 0) continue;
      group.timer -= step;
      while (group.remaining > 0 && group.timer <= 0) {
        this.spawnEnemy(group.type);
        group.remaining -= 1;
        group.timer += group.interval;
      }
    }
  }

  private spawnEnemy(type: EnemyId): void {
    const def = this.config.enemies[type];
    const waveDef = this.config.waves[this.state.wave - 1];
    const hp = Math.max(
      1,
      Math.round(def.hp * (waveDef ? waveDef.hpMult : 1) * this.stageHpMult()),
    );
    this.state.enemies.push({
      id: this.nextId++,
      type,
      hp,
      maxHp: hp,
      dist: 0,
      slowUntil: 0,
      slowFactor: 1,
      alive: true,
    });
    const entry = this.path.points[0];
    this.addEffect("spawn", entry.x, entry.y, { radius: 18, ttl: 0.4, color: this.config.palette.spawnMarker });
  }

  /**
   * Frost auras: recompute each enemy's slow factor every frame. While inside
   * an aura the factor is refreshed and the linger deadline extended; after
   * leaving, the last factor lingers until `slowUntil` passes.
   */
  private applyAuras(): void {
    const time = this.state.time;
    for (const enemy of this.state.enemies) {
      if (!enemy.alive) continue;
      let factor = 1;
      let duration = 0;
      for (const tower of this.state.towers) {
        const def = this.config.towers[tower.type];
        if (def.kind !== "aura") continue;
        const stats = def.levels[tower.level - 1];
        if (stats.slowFactor == null) continue;
        const center = this.towerCenter(tower);
        const pos = pointAtDistance(this.path, enemy.dist);
        if (Math.hypot(pos.x - center.x, pos.y - center.y) <= stats.range) {
          if (stats.slowFactor < factor) factor = stats.slowFactor;
          duration = Math.max(duration, stats.slowDuration ?? 0);
        }
      }
      if (factor < 1) {
        enemy.slowFactor = factor;
        enemy.slowUntil = time + duration;
      } else if (enemy.slowUntil <= time) {
        enemy.slowFactor = 1;
      }
    }
  }

  private moveEnemies(step: number, events: GameEvent[]): void {
    const time = this.state.time;
    const speedMult = this.stageSpeedMult();
    const tile = this.config.grid.tile;
    // Structures on the path, in walking order (for block-and-fight).
    const structures = this.state.towers
      .filter((t) => this.config.towers[t.type].kind === "structure")
      .map((t) => ({ tower: t, cell: this.pathCellIndex.get(cellKey(t.col, t.row)) ?? -1 }))
      .filter((entry) => entry.cell >= 0)
      .sort((a, b) => a.cell - b.cell);

    for (const enemy of this.state.enemies) {
      if (!enemy.alive) continue;
      const def = this.config.enemies[enemy.type];
      const slowed = enemy.slowUntil > time ? enemy.slowFactor : 1;
      const advance = def.speed * speedMult * slowed * step;

      // Block-and-fight: stop at the first barricade at or ahead of the
      // enemy's cell and chew through it (thorns bite back). Movement is
      // clamped to the wall's entry edge, so no enemy can tunnel past a
      // barricade in a single step, at any speed.
      const blocker = this.findBlocker(enemy, structures);
      if (blocker) {
        const blockDist = blocker.cell * tile - tile / 2;
        if (enemy.dist >= blockDist) {
          this.damageStructure(blocker.tower, def.attack * step, enemy, step, events);
          continue;
        }
        enemy.dist += Math.min(advance, blockDist - enemy.dist);
        continue;
      }

      enemy.dist += advance;
      if (enemy.dist >= this.path.totalLength) {
        enemy.alive = false;
        enemy.dist = this.path.totalLength;
        this.state.lives = Math.max(0, this.state.lives - 1);
        // Breaches cost score: reward * penalty multiplier, floored at 0.
        const penalty = Math.round(
          def.reward * this.stageRewardMult() * this.config.scoring.breachPenaltyMult,
        );
        this.state.score = Math.max(0, this.state.score - penalty);
        events.push({ type: "lifeLost", livesLeft: this.state.lives });
        const exit = this.path.points[this.path.points.length - 1];
        this.addEffect("leak", exit.x, exit.y, { radius: 30, ttl: 0.5, color: this.config.palette.spawnMarker });
        this.setMessage("Hull breach! -1 hull", "error");
        if (this.state.lives <= 0) {
          this.state.phase = "lost";
          this.state.waveActive = false;
          events.push({ type: "lost" });
        }
      }
    }
  }

  /**
   * The nearest structure at or ahead of the enemy's current path cell, or
   * null when nothing blocks it. `structures` is sorted by walking order, so
   * the first entry with cell index >= the enemy's cell index is the blocker.
   */
  private findBlocker(
    enemy: Enemy,
    structures: Array<{ tower: Tower; cell: number }>,
  ): { tower: Tower; cell: number } | null {
    const enemyCell = Math.round(enemy.dist / this.config.grid.tile);
    for (const entry of structures) {
      if (entry.cell >= enemyCell) return entry;
    }
    return null;
  }

  /** Apply damage to a structure; thorns reflect, destruction is final. */
  private damageStructure(
    tower: Tower,
    damage: number,
    attacker: Enemy,
    step: number,
    events: GameEvent[],
  ): void {
    // Another enemy may have finished it off earlier this same frame.
    if (!this.state.towers.some((t) => t.id === tower.id)) return;
    const def = this.config.towers[tower.type];
    const stats = def.levels[tower.level - 1];
    tower.hp = Math.max(0, (tower.hp ?? 0) - damage);
    const thorns = stats.thorns ?? 0;
    if (thorns > 0 && attacker.alive) attacker.hp -= thorns * step;
    if (tower.hp > 0) return;
    this.state.towers = this.state.towers.filter((t) => t.id !== tower.id);
    if (this.state.selectedTowerId === tower.id) this.state.selectedTowerId = null;
    const center = this.towerCenter(tower);
    this.addEffect("death", center.x, center.y, {
      radius: this.config.grid.tile * 0.7,
      ttl: 0.4,
      color: def.accent,
    });
    events.push({ type: "barricadeDestroyed" });
    this.setMessage(`${def.name} destroyed!`, "error");
  }

  /**
   * Targeting: among living enemies within range, pick the one furthest along
   * the path ("first" targeting — the classic TD rule, so towers focus the
   * enemy closest to escaping).
   */
  findTarget(tower: Tower, range: number): Enemy | null {
    const center = this.towerCenter(tower);
    let best: Enemy | null = null;
    for (const enemy of this.state.enemies) {
      if (!enemy.alive || enemy.hp <= 0) continue;
      const pos = pointAtDistance(this.path, enemy.dist);
      if (Math.hypot(pos.x - center.x, pos.y - center.y) > range) continue;
      if (best === null || enemy.dist > best.dist) best = enemy;
    }
    return best;
  }

  private towerStep(step: number, events: GameEvent[]): void {
    for (const tower of this.state.towers) {
      const def = this.config.towers[tower.type];
      if (def.kind === "aura" || def.kind === "structure") continue; // passive, never fires
      const stats = def.levels[tower.level - 1];
      tower.cooldown -= step;
      if (tower.cooldown > 0) continue;
      const target = this.findTarget(tower, stats.range);
      if (!target) {
        tower.targetId = null;
        continue;
      }
      const center = this.towerCenter(tower);
      const pos = pointAtDistance(this.path, target.dist);
      tower.angle = Math.atan2(pos.y - center.y, pos.x - center.x);
      tower.targetId = target.id;
      tower.cooldown = stats.fireInterval;
      events.push({ type: "towerFired", towerType: tower.type });
      if (def.kind === "hitscan") {
        this.damageEnemy(target, stats.damage);
        this.addEffect("beam", center.x, center.y, {
          x2: pos.x,
          y2: pos.y,
          ttl: 0.12,
          color: def.accent,
        });
      } else {
        this.state.projectiles.push({
          id: this.nextId++,
          x: center.x,
          y: center.y,
          targetId: target.id,
          speed: stats.projectileSpeed ?? 400,
          damage: stats.damage,
          splashRadius: stats.splashRadius ?? 0,
          towerType: tower.type,
        });
      }
    }
  }

  private projectileStep(step: number, events: GameEvent[]): void {
    const remaining: Projectile[] = [];
    for (const proj of this.state.projectiles) {
      const target = this.state.enemies.find((e) => e.id === proj.targetId && e.alive && e.hp > 0);
      if (!target) {
        // Target died in flight: the shot is lost. Safe, no crash.
        continue;
      }
      const pos = pointAtDistance(this.path, target.dist);
      const dx = pos.x - proj.x;
      const dy = pos.y - proj.y;
      const dist = Math.hypot(dx, dy);
      const travel = proj.speed * step;
      const hitDist = Math.max(travel, this.config.enemies[target.type].radius + 2);
      if (dist <= hitDist) {
        this.damageEnemy(target, proj.damage);
        if (proj.splashRadius > 0) {
          this.addEffect("splash", pos.x, pos.y, {
            radius: proj.splashRadius,
            ttl: 0.3,
            color: this.config.towers[proj.towerType].accent,
          });
          for (const enemy of this.state.enemies) {
            if (enemy.id === target.id || !enemy.alive || enemy.hp <= 0) continue;
            const ep = pointAtDistance(this.path, enemy.dist);
            if (Math.hypot(ep.x - pos.x, ep.y - pos.y) <= proj.splashRadius) {
              this.damageEnemy(enemy, proj.damage);
            }
          }
        } else {
          this.addEffect("spark", pos.x, pos.y, { ttl: 0.15, color: "#ffd24a" });
        }
      } else {
        proj.x += (dx / dist) * travel;
        proj.y += (dy / dist) * travel;
        remaining.push(proj);
      }
    }
    this.state.projectiles = remaining;
  }

  /** Apply damage. Death itself is resolved once per frame in resolveDeaths. */
  private damageEnemy(enemy: Enemy, damage: number): void {
    if (!enemy.alive) return;
    enemy.hp -= damage;
  }

  private resolveDeaths(events: GameEvent[]): void {
    for (const enemy of this.state.enemies) {
      if (enemy.alive && enemy.hp <= 0) {
        enemy.alive = false;
        const def = this.config.enemies[enemy.type];
        const reward = Math.round(def.reward * this.stageRewardMult());
        this.state.money += reward;
        this.state.score += reward;
        this.state.kills += 1;
        const pos = pointAtDistance(this.path, enemy.dist);
        this.addEffect("death", pos.x, pos.y, {
          radius: def.radius * 2.2,
          ttl: 0.35,
          color: "#ff5522",
        });
        events.push({ type: "enemyDied", enemyType: enemy.type, reward });
      }
    }
    this.state.enemies = this.state.enemies.filter((e) => e.alive);
  }

  /** Wave cleared when every group has spawned and the field is empty. */
  private checkWaveEnd(events: GameEvent[]): void {
    const s = this.state;
    if (s.phase !== "running" || !s.waveActive) return;
    const allSpawned = s.spawnGroups.every((g) => g.remaining <= 0);
    if (!allSpawned || s.enemies.length > 0) return;

    const waveDef = this.config.waves[s.wave - 1];
    const bonus = Math.round(waveDef.reward * this.stageRewardMult());
    s.waveActive = false;
    s.money += bonus;
    s.score += bonus;
    events.push({ type: "waveCleared", wave: s.wave, bonus });
    this.setMessage(`Wave ${s.wave} cleared! +${bonus} credits`, "info");
    if (s.wave >= this.config.waves.length) {
      // Endless: clearing the last wave of a stage opens the next one.
      const stageBonus = this.config.stages.stageClearBonus * s.stage;
      s.score += stageBonus;
      s.phase = "stageClear";
      events.push({ type: "stageCleared", stage: s.stage, bonus: stageBonus });
    }
  }

  private addEffect(
    kind: EffectKind,
    x: number,
    y: number,
    opts: { x2?: number; y2?: number; radius?: number; ttl: number; color: string },
  ): void {
    const effect: Effect = {
      id: this.nextId++,
      kind,
      x,
      y,
      x2: opts.x2,
      y2: opts.y2,
      radius: opts.radius,
      ttl: opts.ttl,
      maxTtl: opts.ttl,
      color: opts.color,
    };
    this.state.effects.push(effect);
    if (this.state.effects.length > MAX_EFFECTS) {
      this.state.effects.splice(0, this.state.effects.length - MAX_EFFECTS);
    }
  }

  private ageEffects(step: number): void {
    for (const effect of this.state.effects) effect.ttl -= step;
    this.state.effects = this.state.effects.filter((e) => e.ttl > 0);
  }

  private ageMessage(step: number): void {
    if (this.state.message == null) return;
    this.state.messageTtl -= step;
    if (this.state.messageTtl <= 0) {
      this.state.message = null;
    }
  }

  private setMessage(text: string, kind: HudMessage["kind"]): void {
    this.state.message = { text, kind };
    this.state.messageTtl = MESSAGE_TTL;
  }

  /** Emit an invalid-placement event plus its human-readable message. */
  private raiseInvalid(reason: InvalidReason, events: GameEvent[]): void {
    events.push({ type: "invalid", reason });
    const text =
      reason === "outOfBounds"
        ? "Outside the board"
        : reason === "onPath"
          ? "Barricades must be built on the enemy path"
          : reason === "offPath"
            ? "Turrets can't be built on the enemy path"
            : reason === "occupied"
              ? "Tile already occupied"
              : reason === "insufficientFunds"
                ? "Not enough credits"
                : "Not possible right now";
    this.setMessage(text, "error");
  }

  /** Notify HUD listeners (signature-gated) and return the event list. */
  private finish(events: GameEvent[]): GameEvent[] {
    this.syncHud();
    return events;
  }

  /** Compare a cheap signature of HUD-relevant values; notify on change only. */
  private syncHud(): void {
    const s = this.state;
    const tower = s.selectedTowerId != null ? s.towers.find((t) => t.id === s.selectedTowerId) : undefined;
    const signature = [
      s.phase,
      s.stage,
      s.money,
      s.lives,
      s.score,
      s.wave,
      s.waveActive,
      s.repairs,
      s.selectedTowerId ?? "",
      tower ? `${tower.type}:${tower.level}:${tower.invested}:${tower.hp ?? ""}` : "",
      s.message ? `${s.message.kind}:${s.message.text}` : "",
    ].join("|");
    if (signature === this.lastHudSignature) return;
    this.lastHudSignature = signature;
    for (const listener of [...this.listeners]) listener();
  }
}