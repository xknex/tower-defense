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
import { buildPath, cellKey, pointAtDistance, type PathGeometry } from "./path";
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
  private readonly path: PathGeometry;
  private state: GameState;
  private nextId = 1;
  private listeners: Array<() => void> = [];
  private lastHudSignature = "";

  constructor(config: GameConfig = GAME_CONFIG) {
    this.config = config;
    this.path = buildPath(config.pathWaypoints, config.grid.tile);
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
      };
    }
    return {
      phase: s.phase,
      money: s.money,
      lives: s.lives,
      wave: s.wave,
      waveTotal: this.config.waves.length,
      waveActive: s.waveActive,
      kills: s.kills,
      selected,
      message: s.message,
      canBuild: s.phase === "ready" || s.phase === "running" || s.phase === "paused",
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
    s.spawnGroups = def.groups.map((g) => ({
      type: g.type,
      remaining: g.count,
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
   * Place a tower on a grid cell. Validates phase, bounds, path occupancy,
   * duplicate towers and funds; every failure emits an `invalid` event with a
   * reason and a HUD message, and leaves state untouched.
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
    if (this.path.cells.has(cellKey(col, row))) {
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
    s.towers.push({
      id: this.nextId++,
      type,
      col,
      row,
      level: 1,
      cooldown: 0,
      invested: def.cost,
      angle: 0,
      targetId: null,
    });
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

  private freshState(phase: GamePhase): GameState {
    return {
      phase,
      money: this.config.economy.startMoney,
      lives: this.config.economy.startLives,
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
      kills: 0,
    };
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
    const hp = Math.max(1, Math.round(def.hp * (waveDef ? waveDef.hpMult : 1)));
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
    for (const enemy of this.state.enemies) {
      if (!enemy.alive) continue;
      const def = this.config.enemies[enemy.type];
      const slowed = enemy.slowUntil > time ? enemy.slowFactor : 1;
      enemy.dist += def.speed * slowed * step;
      if (enemy.dist >= this.path.totalLength) {
        enemy.alive = false;
        enemy.dist = this.path.totalLength;
        this.state.lives = Math.max(0, this.state.lives - 1);
        events.push({ type: "lifeLost", livesLeft: this.state.lives });
        const exit = this.path.points[this.path.points.length - 1];
        this.addEffect("leak", exit.x, exit.y, { radius: 30, ttl: 0.5, color: this.config.palette.spawnMarker });
        this.setMessage("Enemy breached the line!", "error");
        if (this.state.lives <= 0) {
          this.state.phase = "lost";
          this.state.waveActive = false;
          events.push({ type: "lost" });
        }
      }
    }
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
      if (def.kind === "aura") continue; // passive field, never fires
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
        this.state.money += def.reward;
        this.state.kills += 1;
        const pos = pointAtDistance(this.path, enemy.dist);
        this.addEffect("death", pos.x, pos.y, {
          radius: def.radius * 2.2,
          ttl: 0.35,
          color: "#ff5522",
        });
        events.push({ type: "enemyDied", enemyType: enemy.type, reward: def.reward });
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
    s.waveActive = false;
    s.money += waveDef.reward;
    events.push({ type: "waveCleared", wave: s.wave, bonus: waveDef.reward });
    this.setMessage(`Wave ${s.wave} cleared! +${waveDef.reward} credits`, "info");
    if (s.wave >= this.config.waves.length) {
      s.phase = "won";
      events.push({ type: "won" });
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
          ? "Can't build on the enemy path"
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
      s.money,
      s.lives,
      s.wave,
      s.waveActive,
      s.selectedTowerId ?? "",
      tower ? `${tower.type}:${tower.level}:${tower.invested}` : "",
      s.message ? `${s.message.kind}:${s.message.text}` : "",
    ].join("|");
    if (signature === this.lastHudSignature) return;
    this.lastHudSignature = signature;
    for (const listener of [...this.listeners]) listener();
  }
}