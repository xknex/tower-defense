/**
 * Unit tests for the core game engine: placement rules, targeting, damage,
 * economy, wave progression, win/lose conditions and fail-safe behavior.
 *
 * The engine is pure TypeScript, so these tests need no DOM.
 */

import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../config";
import { GameEngine } from "../engine";
import { buildPath } from "../path";
import type { GameConfig, GameEvent, StageDef } from "../types";

/** Build an engine with optional config overrides. */
function makeEngine(overrides: Partial<GameConfig> = {}): GameEngine {
  return new GameEngine(overrides);
}

/** Override stage 1 only (keeps its path and waves unless patched). */
function stage1(partial: Partial<StageDef>): Partial<GameConfig> {
  return { stages: [{ ...DEFAULT_CONFIG.stages[0], ...partial }] };
}

/** Simulate `seconds` of game time at 60fps. */
function simulate(engine: GameEngine, seconds: number): void {
  const dt = 1 / 60;
  const steps = Math.ceil(seconds / dt);
  for (let i = 0; i < steps; i++) engine.update(dt);
}

describe("placement rules", () => {
  it("places a tower on a buildable cell and deducts its cost", () => {
    const engine = makeEngine();
    engine.start();
    const moneyBefore = engine.getState().money;

    const result = engine.placeTower("arrow", 5, 5); // buildable, off-path

    expect(result.ok).toBe(true);
    expect(engine.getState().money).toBe(moneyBefore - DEFAULT_CONFIG.towers.arrow.cost);
    expect(engine.getState().towers).toHaveLength(1);
  });

  it("rejects path cells, occupied cells, out-of-bounds and missing funds", () => {
    const engine = makeEngine();
    engine.start();

    // (1, 7) is on the first path segment.
    expect(engine.placeTower("arrow", 1, 7)).toEqual({ ok: false, reason: "on-path" });
    // (-1, 0) and (99, 99) are off the board.
    expect(engine.placeTower("arrow", -1, 0).reason).toBe("out-of-bounds");
    expect(engine.placeTower("arrow", 99, 99).reason).toBe("out-of-bounds");

    // Occupy a cell, then try to build on it again.
    expect(engine.placeTower("arrow", 5, 5).ok).toBe(true);
    expect(engine.placeTower("arrow", 5, 5)).toEqual({ ok: false, reason: "occupied" });

    // Spend down to below the arrow cost (50), then try to place again.
    const engine2 = makeEngine(stage1({ start: { lives: 20, money: 60 } }));
    engine2.start();
    expect(engine2.placeTower("arrow", 5, 5).ok).toBe(true); // 10 left
    expect(engine2.placeTower("arrow", 6, 5)).toEqual({ ok: false, reason: "insufficient-funds" });
    expect(engine2.getState().towers).toHaveLength(1);
    expect(engine2.getState().money).toBe(10);
  });

  it("does not place towers before the game starts", () => {
    const engine = makeEngine(); // phase: ready
    expect(engine.placeTower("arrow", 5, 5)).toEqual({ ok: false, reason: "not-started" });
    expect(engine.getState().towers).toHaveLength(0);
  });
});

describe("targeting", () => {
  it("attacks the enemy furthest along the path within range", () => {
    const engine = makeEngine();
    engine.start();

    // Leader A walks ~3s (165px) so it is past the first corner, farther
    // from the tower but further along the path. Trailer B just spawned at
    // the entry, closer to the tower.
    engine.spawnEnemy("runner", 1); // A
    simulate(engine, 3);
    engine.spawnEnemy("runner", 1); // B at dist 0

    // Tower near the first segment; both enemies are within its 110px range,
    // but A has the greater path distance and must be targeted.
    expect(engine.placeTower("arrow", 1, 8).ok).toBe(true);
    engine.update(0.01); // first tick: tower fires immediately

    const [a, b] = engine.getState().enemies;
    expect(a.hp).toBe(DEFAULT_CONFIG.enemies.runner.hp - DEFAULT_CONFIG.towers.arrow.levels[0].damage);
    expect(b.hp).toBe(DEFAULT_CONFIG.enemies.runner.hp);
  });

  it("does not fire at enemies out of range", () => {
    const engine = makeEngine();
    engine.start();
    engine.spawnEnemy("runner", 1);
    simulate(engine, 3); // enemy is ~165px along the path

    // Tower far from the path's first segment.
    expect(engine.placeTower("arrow", 15, 1).ok).toBe(true);
    simulate(engine, 1);

    expect(engine.getState().enemies[0].hp).toBe(DEFAULT_CONFIG.enemies.runner.hp);
  });
});

describe("damage and economy", () => {
  it("defeated enemies pay their reward", () => {
    const engine = makeEngine();
    engine.start();
    const moneyBefore = engine.getState().money;

    engine.spawnEnemy("runner", 1);
    // Arrow tower covers the whole first path segment.
    expect(engine.placeTower("arrow", 1, 6).ok).toBe(true);

    simulate(engine, 10);

    expect(engine.getState().enemies).toHaveLength(0);
    expect(engine.getState().kills).toBe(1);
    expect(engine.getState().money).toBe(
      moneyBefore - DEFAULT_CONFIG.towers.arrow.cost + DEFAULT_CONFIG.enemies.runner.reward,
    );
  });

  it("cannon splash damages grouped enemies", () => {
    const engine = makeEngine();
    engine.start();

    engine.spawnEnemy("runner", 1);
    engine.spawnEnemy("runner", 1);
    // Put the second enemy right behind the first so both share splash range.
    const enemies = engine.getState().enemies;
    enemies[1].dist = enemies[0].dist - 20;

    expect(engine.placeTower("cannon", 1, 6).ok).toBe(true);
    engine.update(0.01); // fires at the leader, splashes the trailer

    for (const enemy of enemies) {
      expect(enemy.hp).toBe(DEFAULT_CONFIG.enemies.runner.hp - DEFAULT_CONFIG.towers.cannon.levels[0].damage);
    }
  });

  it("frost slow reduces enemy speed while active", () => {
    const engine = makeEngine();
    engine.start();

    engine.spawnEnemy("runner", 1);
    expect(engine.placeTower("frost", 1, 6).ok).toBe(true);
    engine.update(0.01); // hit applies the slow

    const enemy = engine.getState().enemies[0];
    const slow = DEFAULT_CONFIG.towers.frost.levels[0].slowFactor!;
    expect(enemy.slowTimer).toBeGreaterThan(0);
    expect(enemy.slowFactor).toBe(slow);

    const distAfterHit = enemy.dist;
    simulate(engine, 0.5);
    const moved = enemy.dist - distAfterHit;
    // In 0.5s an unslowed runner moves 27.5px; slowed it moves less.
    expect(moved).toBeLessThan(DEFAULT_CONFIG.enemies.runner.speed * 0.5);
    expect(moved).toBeGreaterThan(0);
  });

  it("upgrades raise the level and deduct the upgrade cost", () => {
    const engine = makeEngine();
    engine.start();
    engine.placeTower("arrow", 5, 5);
    const tower = engine.getState().towers[0];
    const moneyBefore = engine.getState().money;

    expect(engine.upgradeTower(tower.id).ok).toBe(true);

    expect(tower.level).toBe(2);
    expect(tower.invested).toBe(DEFAULT_CONFIG.towers.arrow.cost + DEFAULT_CONFIG.towers.arrow.upgradeCosts[0]);
    expect(engine.getState().money).toBe(moneyBefore - DEFAULT_CONFIG.towers.arrow.upgradeCosts[0]);
  });

  it("selling refunds a fraction of the total investment", () => {
    const engine = makeEngine();
    engine.start();
    engine.placeTower("arrow", 5, 5);
    const tower = engine.getState().towers[0];
    expect(engine.upgradeTower(tower.id).ok).toBe(true); // invested = 90

    const moneyBefore = engine.getState().money;
    expect(engine.sellTower(tower.id).ok).toBe(true);

    const expectedRefund = Math.floor(
      tower.invested * DEFAULT_CONFIG.economy.sellRefundRatio,
    );
    expect(engine.getState().money).toBe(moneyBefore + expectedRefund);
    expect(engine.getState().towers).toHaveLength(0);
    expect(engine.getState().selectedTowerId).toBeNull();
  });

  it("upgrading past max level fails safely", () => {
    // Ample funds so the only blocking rule is the level cap.
    const engine = makeEngine(stage1({ start: { lives: 20, money: 1000 } }));
    engine.start();
    engine.placeTower("arrow", 5, 5);
    const tower = engine.getState().towers[0];

    engine.upgradeTower(tower.id);
    engine.upgradeTower(tower.id);
    expect(engine.upgradeTower(tower.id)).toEqual({ ok: false, reason: "max-level" });
    expect(tower.level).toBe(3);
  });
});

describe("wave progression", () => {
  it("starts a wave, spawns over time, completes and pays the clear bonus", () => {
    const engine = makeEngine();
    engine.start();

    expect(engine.startWave().ok).toBe(true);
    expect(engine.getState().wave).toBe(1);
    expect(engine.getState().waveInProgress).toBe(true);

    // A second start while the wave runs must fail safely.
    expect(engine.startWave()).toEqual({ ok: false, reason: "wave-in-progress" });

    const moneyBefore = engine.getState().money;
    simulate(engine, 60); // no towers: all 8 runners leak, wave completes

    expect(engine.getState().waveInProgress).toBe(false);
    expect(engine.getState().leaked).toBe(8);
    expect(engine.getState().kills).toBe(0);
    expect(engine.getState().lives).toBe(DEFAULT_CONFIG.stages[0].start.lives - 8);
    expect(engine.getState().money).toBe(
      moneyBefore + DEFAULT_CONFIG.economy.waveClearBonusBase + DEFAULT_CONFIG.economy.waveClearBonusPerWave * 1,
    );
  });

  it("spawns enemies gradually rather than all at once", () => {
    const engine = makeEngine();
    engine.start();
    engine.startWave();

    // Lead-in is 0.5s and wave 1's spawn gap is 1.0s, so after 0.6s of
    // simulated time exactly one enemy has appeared.
    simulate(engine, 0.6);
    expect(engine.getState().enemies).toHaveLength(1);

    simulate(engine, 2); // ~2.6s total: three spawns so far
    expect(engine.getState().enemies.length).toBeGreaterThan(1);
    expect(engine.getState().enemies.length).toBeLessThan(8);
  });

  it("win: clearing the final wave ends the game", () => {
    const engine = makeEngine(stage1({
      waves: [{ groups: [{ typeId: "runner", count: 1, gap: 1 }], hpMultiplier: 1 }],
    }));
    engine.start();
    expect(engine.placeTower("arrow", 1, 6).ok).toBe(true);
    engine.startWave();

    simulate(engine, 30);

    expect(engine.getState().phase).toBe("won");
    expect(engine.getState().waveInProgress).toBe(false);
  });

  it("lose: reaching zero lives ends the game and freezes the simulation", () => {
    const engine = makeEngine(stage1({ start: { lives: 1, money: 120 } }));
    engine.start();
    engine.startWave();

    simulate(engine, 60);

    expect(engine.getState().phase).toBe("lost");
    expect(engine.getState().lives).toBe(0);

    // Further updates are safe no-ops in the lost state.
    engine.update(1 / 60);
    expect(engine.getState().phase).toBe("lost");
  });
});

describe("loop safety", () => {
  it("movement is delta-time based (frame-rate independent)", () => {
    const run = (dt: number, steps: number): number => {
      const engine = makeEngine();
      engine.start();
      engine.spawnEnemy("runner", 1);
      for (let i = 0; i < steps; i++) engine.update(dt);
      return engine.getState().enemies[0].dist;
    };

    const slowFrames = run(0.1, 100); // 10s at 10fps
    const fastFrames = run(0.01, 1000); // 10s at 100fps

    expect(Math.abs(slowFrames - fastFrames)).toBeLessThan(0.5);
  });

  it("pausing freezes the simulation", () => {
    const engine = makeEngine();
    engine.start();
    engine.spawnEnemy("runner", 1);

    engine.update(1); // moves 55px
    const dist = engine.getState().enemies[0].dist;

    engine.togglePause();
    engine.update(1); // no-op while paused
    expect(engine.getState().enemies[0].dist).toBe(dist);
    expect(engine.getState().phase).toBe("paused");

    engine.togglePause();
    engine.update(1);
    expect(engine.getState().enemies[0].dist).toBeGreaterThan(dist);
  });

  it("restart resets to a fresh running game", () => {
    const engine = makeEngine();
    engine.start();
    engine.placeTower("arrow", 5, 5);
    engine.startWave();
    simulate(engine, 2);

    engine.restart();

    const s = engine.getState();
    expect(s.phase).toBe("running");
    expect(s.wave).toBe(0);
    expect(s.waveInProgress).toBe(false);
    expect(s.towers).toHaveLength(0);
    expect(s.enemies).toHaveLength(0);
    expect(s.lives).toBe(DEFAULT_CONFIG.stages[0].start.lives);
    expect(s.money).toBe(DEFAULT_CONFIG.stages[0].start.money);
  });

  it("invalid commands and phases fail safely without throwing", () => {
    const engine = makeEngine(); // phase: ready

    expect(engine.startWave().ok).toBe(false);
    expect(engine.placeTower("arrow", 1, 1).ok).toBe(false);
    expect(engine.upgradeTower(9999).ok).toBe(false);
    expect(engine.sellTower(9999).ok).toBe(false);
    expect(engine.togglePause().ok).toBe(false);

    // Updating in a non-running phase is a no-op, not a crash.
    engine.update(1 / 60);
    expect(engine.getState().phase).toBe("ready");

    // Garbage delta values are ignored.
    engine.start();
    engine.update(NaN);
    engine.update(-5);
    engine.update(Infinity);
    expect(engine.getState().phase).toBe("running");
  });
});

describe("balance smoke test", () => {
  it("wave 1 is clearable with two starting-money arrow towers and no leaks", () => {
    const engine = makeEngine();
    engine.start();

    // The two cheapest towers, both covering the first path segment.
    expect(engine.placeTower("arrow", 1, 6).ok).toBe(true);
    expect(engine.placeTower("arrow", 2, 8).ok).toBe(true);
    expect(engine.getState().money).toBe(
      DEFAULT_CONFIG.stages[0].start.money - 2 * DEFAULT_CONFIG.towers.arrow.cost,
    );

    engine.startWave();
    simulate(engine, 60);

    expect(engine.getState().waveInProgress).toBe(false);
    expect(engine.getState().kills).toBe(8);
    expect(engine.getState().leaked).toBe(0);
    expect(engine.getState().lives).toBe(DEFAULT_CONFIG.stages[0].start.lives);
  });
});

describe("stage progression", () => {
  /** Minimal single-wave stage: one runner, fresh resources, custom path. */
  function miniStage(id: string, waypoints: ReadonlyArray<readonly [number, number]>): StageDef {
    return {
      id,
      name: id,
      pathWaypoints: waypoints,
      start: { lives: 20, money: 100 },
      waves: [{ groups: [{ typeId: "runner", count: 1, gap: 1 }], hpMultiplier: 1 }],
    };
  }

  const TWO_STAGES: Partial<GameConfig> = {
    stages: [
      miniStage("alpha", [
        [-1, 7],
        [18, 7],
      ]),
      miniStage("beta", [
        [-1, 2],
        [2, 2],
        [2, 11],
        [18, 11],
      ]),
    ],
  };

  it("clearing a non-final stage's last wave enters stage-clear, not won", () => {
    const engine = makeEngine(TWO_STAGES);
    engine.start();
    engine.startWave();
    simulate(engine, 60); // the lone runner leaks; the wave completes

    expect(engine.getState().phase).toBe("stage-clear");
    expect(engine.getState().stageIndex).toBe(0);
  });

  it("nextStage swaps the path and resets to the new stage's resources", () => {
    const engine = makeEngine(TWO_STAGES);
    engine.start();
    expect(engine.placeTower("arrow", 5, 6).ok).toBe(true); // tower on stage 1
    const lenBefore = engine.getPath().totalLength;
    engine.startWave();
    simulate(engine, 60);

    expect(engine.nextStage().ok).toBe(true);

    const s = engine.getState();
    expect(s.phase).toBe("running");
    expect(s.stageIndex).toBe(1);
    expect(s.wave).toBe(0);
    expect(s.waveInProgress).toBe(false);
    expect(s.towers).toHaveLength(0); // towers do not carry over
    expect(s.lives).toBe(20);
    expect(s.money).toBe(100);
    expect(engine.getPath().totalLength).not.toBe(lenBefore); // new map
  });

  it("nextStage is rejected outside the stage-clear phase", () => {
    const engine = makeEngine(TWO_STAGES);
    expect(engine.nextStage()).toEqual({ ok: false, reason: "wrong-phase" }); // ready
    engine.start();
    expect(engine.nextStage()).toEqual({ ok: false, reason: "wrong-phase" }); // running
  });

  it("clearing the final stage wins the game", () => {
    const engine = makeEngine(TWO_STAGES);
    engine.start();
    engine.startWave();
    simulate(engine, 60);
    expect(engine.nextStage().ok).toBe(true);
    engine.startWave();
    simulate(engine, 60);

    expect(engine.getState().phase).toBe("won");
    expect(engine.getState().stageIndex).toBe(1);
  });

  it("restart returns to stage 1 with its original path", () => {
    const engine = makeEngine(TWO_STAGES);
    engine.start();
    engine.startWave();
    simulate(engine, 60);
    expect(engine.nextStage().ok).toBe(true);

    engine.restart();

    const s = engine.getState();
    expect(s.stageIndex).toBe(0);
    expect(s.phase).toBe("running");
    expect(s.wave).toBe(0);
    expect(s.towers).toHaveLength(0);
    expect(s.lives).toBe(20);
    expect(s.money).toBe(100);
  });

  it("portals sit on the board edges for every shipped stage", () => {
    const expected = [
      { entry: { col: 0, row: 7 }, exit: { col: 19, row: 9 } }, // Crossroads
      { entry: { col: 0, row: 2 }, exit: { col: 19, row: 11 } }, // Switchback
      { entry: { col: 0, row: 12 }, exit: { col: 19, row: 1 } }, // The Gauntlet
    ];
    DEFAULT_CONFIG.stages.forEach((stage, i) => {
      const p = buildPath(stage.pathWaypoints, DEFAULT_CONFIG.grid);
      expect(p.entry).toEqual(expected[i].entry);
      expect(p.exit).toEqual(expected[i].exit);
    });
  });

  it("ui state exposes stage info", () => {
    const engine = makeEngine(TWO_STAGES);
    const ui = engine.getUiState();
    expect(ui.stageIndex).toBe(0);
    expect(ui.totalStages).toBe(2);
    expect(ui.stageName).toBe("alpha");
    expect(ui.nextStageName).toBe("beta");
    expect(ui.totalWaves).toBe(1);

    engine.start();
    engine.startWave();
    simulate(engine, 60);
    engine.nextStage();

    const ui2 = engine.getUiState();
    expect(ui2.stageName).toBe("beta");
    expect(ui2.nextStageName).toBeNull();
  });
});

describe("game events", () => {
  /** Engine plus an event collector. */
  function makeCollectingEngine(overrides: Partial<GameConfig> = {}): {
    engine: GameEngine;
    events: GameEvent[];
  } {
    const events: GameEvent[] = [];
    return { engine: new GameEngine(overrides, (e) => events.push(e)), events };
  }

  it("announces build and invalid events on placement", () => {
    const { engine, events } = makeCollectingEngine(
      stage1({ start: { lives: 20, money: 200 } }),
    );
    engine.start();

    expect(engine.placeTower("arrow", 5, 5).ok).toBe(true);
    expect(events).toContainEqual({ type: "build", towerType: "arrow" });

    events.length = 0;
    expect(engine.placeTower("arrow", 1, 7).reason).toBe("on-path"); // on the path
    expect(events).toContainEqual({ type: "invalid" });
  });

  it("announces shoot and kill events during combat", () => {
    const { engine, events } = makeCollectingEngine();
    engine.start();
    engine.spawnEnemy("runner", 1);
    expect(engine.placeTower("arrow", 1, 6).ok).toBe(true); // covers the first segment
    simulate(engine, 10);

    expect(events.some((e) => e.type === "shoot" && e.towerType === "arrow")).toBe(true);
    expect(events.some((e) => e.type === "kill" && e.enemyType === "runner")).toBe(true);
  });

  it("announces bossSpawn when a boss enters the field", () => {
    const { engine, events } = makeCollectingEngine();
    engine.start();
    engine.spawnEnemy("boss", 1);
    expect(events).toContainEqual({ type: "bossSpawn" });
  });

  it("announces the wave lifecycle: start, clear, stage-clear and won", () => {
    // Single-wave stage 1 of a two-stage config: wave clear + stage clear.
    const mini: StageDef = {
      id: "solo",
      name: "solo",
      pathWaypoints: [
        [-1, 7],
        [18, 7],
      ],
      start: { lives: 20, money: 100 },
      waves: [{ groups: [{ typeId: "runner", count: 1, gap: 1 }], hpMultiplier: 1 }],
    };
    const { engine, events } = makeCollectingEngine({ stages: [mini] });
    engine.start();
    engine.startWave();
    expect(events).toContainEqual({ type: "waveStart", wave: 1 });

    simulate(engine, 60); // lone runner leaks; wave completes; last stage -> won
    expect(events).toContainEqual({ type: "leak", enemyType: "runner" });
    expect(events).toContainEqual({ type: "waveClear", wave: 1 });
    expect(events).toContainEqual({ type: "won" });
    expect(events.some((e) => e.type === "stageClear")).toBe(false);
  });

  it("announces stageClear (not won) between stages", () => {
    const mini: StageDef = {
      id: "first",
      name: "first",
      pathWaypoints: [
        [-1, 7],
        [18, 7],
      ],
      start: { lives: 20, money: 100 },
      waves: [{ groups: [{ typeId: "runner", count: 1, gap: 1 }], hpMultiplier: 1 }],
    };
    const { engine, events } = makeCollectingEngine({ stages: [mini, { ...mini, id: "second" }] });
    engine.start();
    engine.startWave();
    simulate(engine, 60);

    expect(events).toContainEqual({ type: "waveClear", wave: 1 });
    expect(events).toContainEqual({ type: "stageClear" });
    expect(events.some((e) => e.type === "won")).toBe(false);
  });

  it("announces lost when the last life is leaked", () => {
    const { engine, events } = makeCollectingEngine(
      stage1({ start: { lives: 1, money: 120 } }),
    );
    engine.start();
    engine.startWave();
    simulate(engine, 60); // no towers: everything leaks, lives hit 0

    expect(events.some((e) => e.type === "leak")).toBe(true);
    expect(events).toContainEqual({ type: "lost" });
  });

  it("announces upgrade and sell events", () => {
    const { engine, events } = makeCollectingEngine();
    engine.start();
    engine.placeTower("arrow", 5, 5);
    const tower = engine.getState().towers[0];

    expect(engine.upgradeTower(tower.id).ok).toBe(true);
    expect(engine.sellTower(tower.id).ok).toBe(true);
    expect(events).toContainEqual({ type: "upgrade" });
    expect(events).toContainEqual({ type: "sell" });
  });

  it("a throwing event listener cannot break the engine", () => {
    const engine = new GameEngine({}, () => {
      throw new Error("listener exploded");
    });
    engine.start();
    expect(engine.placeTower("arrow", 5, 5).ok).toBe(true);
    expect(engine.startWave().ok).toBe(true);
    simulate(engine, 2); // spawning/movement run fine despite the bad listener
    expect(engine.getState().phase).toBe("running");
  });
});