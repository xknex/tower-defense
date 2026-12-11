/**
 * Engine tests — targeting, damage, economy, wave progression, stage
 * clearing/continuation, endless-stage scaling, scoring, barricades,
 * hull repair, invalid-placement handling, pause/restart, HUD
 * subscription and frame-rate independence. All pure logic; no DOM involved.
 */

import { describe, expect, it } from "vitest";
import { GAME_CONFIG, GRID, type GameConfig } from "@/game/config";
import { GameEngine } from "@/game/engine";
import type { Enemy, GameEvent, WaveDef } from "@/game/types";

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

function makeConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return { ...GAME_CONFIG, ...overrides };
}

let fakeId = 1000;

/** Insert an enemy directly at a path distance (bypasses wave spawning). */
function spawnEnemy(engine: GameEngine, type: Enemy["type"], dist: number): Enemy {
  const def = engine.getConfig().enemies[type];
  const enemy: Enemy = {
    id: fakeId++,
    type,
    hp: def.hp,
    maxHp: def.hp,
    dist,
    slowUntil: 0,
    slowFactor: 1,
    alive: true,
  };
  engine.getState().enemies.push(enemy);
  return enemy;
}

function collect(events: GameEvent[], type: GameEvent["type"]): GameEvent[] {
  return events.filter((e) => e.type === type);
}

/* ------------------------------------------------------------------ */
/* Targeting                                                            */
/* ------------------------------------------------------------------ */

describe("targeting", () => {
  it("picks the enemy furthest along the path within range", () => {
    const engine = new GameEngine();
    engine.start();
    engine.placeTower("pulse", 2, 3); // center (130, 182)
    const tower = engine.getState().towers[0];
    const range = GAME_CONFIG.towers.pulse.levels[0].range; // 115

    // First segment runs along y=130 from x=26. Enemy A at dist 104 -> (130,130),
    // 52px from the tower. Enemy B at dist 50 -> (76,130), ~75px away. Both in
    // range; A is further along the path and must be targeted.
    spawnEnemy(engine, "grunt", 104);
    spawnEnemy(engine, "grunt", 50);
    const target = engine.findTarget(tower, range);
    expect(target).not.toBeNull();
    expect(target?.dist).toBe(104);
  });

  it("returns null when nothing is in range", () => {
    const engine = new GameEngine();
    engine.start();
    engine.placeTower("pulse", 2, 3);
    const tower = engine.getState().towers[0];
    const range = GAME_CONFIG.towers.pulse.levels[0].range;
    // dist 400 puts the enemy on the second (vertical) segment, ~174px away.
    spawnEnemy(engine, "grunt", 400);
    expect(engine.findTarget(tower, range)).toBeNull();
  });

  it("ignores dead enemies", () => {
    const engine = new GameEngine();
    engine.start();
    engine.placeTower("pulse", 2, 3);
    const tower = engine.getState().towers[0];
    const range = GAME_CONFIG.towers.pulse.levels[0].range;
    const dead = spawnEnemy(engine, "grunt", 104);
    dead.alive = false;
    expect(engine.findTarget(tower, range)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Damage                                                               */
/* ------------------------------------------------------------------ */

describe("damage", () => {
  it("hitscan towers kill in the same frame they fire", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }));
    engine.start();
    const events = engine.placeTower("rail", 2, 3); // range 260 covers segment 1
    expect(collect(events, "towerPlaced")).toHaveLength(1);
    const moneyBefore = engine.getState().money;
    spawnEnemy(engine, "grunt", 104); // 70hp, rail L1 deals 70

    for (let i = 0; i < 50 && engine.getState().enemies.length > 0; i++) {
      engine.update(0.05);
    }
    expect(engine.getState().enemies).toHaveLength(0);
    expect(engine.getState().kills).toBe(1);
    expect(engine.getState().money).toBe(moneyBefore + GAME_CONFIG.enemies.grunt.reward);
  });

  it("projectile towers damage through travelling shots", () => {
    // Weaken grunts (40 hp) so the single pulse tower's ~8 in-range shots
    // (8 dmg each) are lethal before the grunt walks out of range.
    const config = makeConfig({
      economy: { ...GAME_CONFIG.economy, startMoney: 1000 },
      enemies: { ...GAME_CONFIG.enemies, grunt: { ...GAME_CONFIG.enemies.grunt, hp: 40 } },
    });
    const engine = new GameEngine(config);
    engine.start();
    engine.placeTower("pulse", 2, 3);
    spawnEnemy(engine, "grunt", 60); // close to the tower; shot travel is short
    let sawProjectile = false;
    for (let i = 0; i < 200 && engine.getState().enemies.length > 0; i++) {
      engine.update(0.05);
      if (engine.getState().projectiles.length > 0) sawProjectile = true;
    }
    expect(sawProjectile).toBe(true);
    expect(engine.getState().kills).toBe(1);
  });

  it("splash damages every enemy inside the blast radius", () => {
    // Weaken grunts so one cannon impact (26 dmg) is lethal.
    const config = makeConfig({
      economy: { ...GAME_CONFIG.economy, startMoney: 1000 },
      enemies: { ...GAME_CONFIG.enemies, grunt: { ...GAME_CONFIG.enemies.grunt, hp: 20 } },
    });
    const engine = new GameEngine(config);
    engine.start();
    engine.placeTower("cannon", 2, 3);
    // Two grunts 10px apart — well inside the 55px splash radius.
    spawnEnemy(engine, "grunt", 100);
    spawnEnemy(engine, "grunt", 110);
    for (let i = 0; i < 400 && engine.getState().kills < 2; i++) {
      engine.update(0.05);
    }
    expect(engine.getState().kills).toBe(2);
  });

  it("frost auras slow enemies inside their field", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }));
    engine.start();
    engine.placeTower("frost", 2, 3); // range 95 covers the point 52px away
    const enemy = spawnEnemy(engine, "grunt", 104);
    engine.update(0.05);
    expect(enemy.slowUntil).toBeGreaterThan(0);
    expect(enemy.slowFactor).toBeLessThan(1);
    // Slowed movement: the distance covered in one step is less than at base speed.
    const distBefore = enemy.dist;
    engine.update(0.05);
    const delta = enemy.dist - distBefore;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(GAME_CONFIG.enemies.grunt.speed * 0.05);
  });
});

/* ------------------------------------------------------------------ */
/* Economy                                                              */
/* ------------------------------------------------------------------ */

describe("economy", () => {
  it("placement costs money and sells refund a fraction of the investment", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }));
    engine.start();
    engine.placeTower("pulse", 6, 5); // cost 50
    expect(engine.getState().money).toBe(950);
    const tower = engine.getState().towers[0];
    engine.clickTile(6, 5);
    expect(engine.getState().selectedTowerId).toBe(tower.id);
    expect(engine.getHudData().selected?.sellValue).toBe(Math.floor(50 * GAME_CONFIG.economy.sellRefund));
    const before = engine.getState().money;
    engine.sellSelected();
    expect(engine.getState().money).toBe(before + Math.floor(50 * GAME_CONFIG.economy.sellRefund));
    expect(engine.getState().towers).toHaveLength(0);
    expect(engine.getState().selectedTowerId).toBeNull();
  });

  it("upgrades raise level, cost credits and increase the refund base", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }));
    engine.start();
    engine.placeTower("pulse", 6, 5); // 50
    engine.clickTile(6, 5);
    const tower = engine.getState().towers[0];
    expect(engine.getHudData().selected?.upgradeCost).toBe(GAME_CONFIG.towers.pulse.upgradeCosts[0]);

    engine.upgradeSelected();
    expect(tower.level).toBe(2);
    expect(engine.getState().money).toBe(1000 - 50 - GAME_CONFIG.towers.pulse.upgradeCosts[0]);

    engine.upgradeSelected();
    expect(tower.level).toBe(3);
    expect(engine.getState().money).toBe(1000 - 50 - GAME_CONFIG.towers.pulse.upgradeCosts[0] - GAME_CONFIG.towers.pulse.upgradeCosts[1]);

    // Max level: further upgrades are safe no-ops.
    const events = engine.upgradeSelected();
    expect(tower.level).toBe(3);
    expect(collect(events, "towerUpgraded")).toHaveLength(0);
    expect(engine.getHudData().selected?.upgradeCost).toBeNull();

    // Refund is computed on everything invested (50+40+70 = 160).
    const before = engine.getState().money;
    engine.sellSelected();
    expect(engine.getState().money).toBe(before + Math.floor(160 * GAME_CONFIG.economy.sellRefund));
  });

  it("kills award the enemy reward", () => {
    // Rail (200cr) one-shots grunts; two kills must add two rewards.
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 400 } }),
    );
    engine.start();
    engine.placeTower("rail", 2, 3); // 400 - 200 = 200 credits left
    expect(engine.getState().money).toBe(200);
    spawnEnemy(engine, "grunt", 104);
    spawnEnemy(engine, "grunt", 112);
    for (let i = 0; i < 200 && engine.getState().kills < 2; i++) {
      engine.update(0.05);
    }
    expect(engine.getState().kills).toBe(2);
    expect(engine.getState().money).toBe(200 + 2 * GAME_CONFIG.enemies.grunt.reward);
  });
});

/* ------------------------------------------------------------------ */
/* Invalid placement                                                    */
/* ------------------------------------------------------------------ */

describe("invalid placement handling", () => {
  it("rejects path cells, occupied cells and out-of-bounds cells safely", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }));
    engine.start();

    let events = engine.placeTower("pulse", 2, 2); // turrets may not stand on the path
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "offPath" });
    expect(engine.getState().towers).toHaveLength(0);
    expect(engine.getState().money).toBe(1000);

    events = engine.placeTower("pulse", 6, 5); // free cell
    expect(collect(events, "towerPlaced")).toHaveLength(1);
    events = engine.placeTower("pulse", 6, 5); // occupied
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "occupied" });
    expect(engine.getState().towers).toHaveLength(1);

    events = engine.placeTower("pulse", -1, 0); // out of bounds
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "outOfBounds" });
    events = engine.placeTower("pulse", 99, 99);
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "outOfBounds" });
  });

  it("rejects placement without funds without touching state", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 50 } }));
    engine.start();
    const events = engine.placeTower("cannon", 6, 5); // cost 120 > 50
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "insufficientFunds" });
    expect(engine.getState().money).toBe(50);
    expect(engine.getState().towers).toHaveLength(0);
    // A HUD message explains why.
    expect(engine.getHudData().message?.kind).toBe("error");
  });

  it("rejects actions after the game ends", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startLives: 1 }, waves: GAME_CONFIG.waves.slice(0, 1) }),
    );
    engine.start();
    engine.startWave();
    for (let i = 0; i < 20000 && engine.getState().phase !== "lost"; i++) {
      engine.update(0.1);
    }
    expect(engine.getState().phase).toBe("lost");
    const events = engine.placeTower("pulse", 6, 5);
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "wrongPhase" });
    expect(engine.getState().towers).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Wave progression                                                     */
/* ------------------------------------------------------------------ */

describe("wave progression", () => {
  it("starts waves one at a time and refuses double starts", () => {
    const engine = new GameEngine(makeConfig({ waves: GAME_CONFIG.waves.slice(0, 2) }));
    engine.start();
    const events = engine.startWave();
    expect(collect(events, "waveStarted")[0]).toMatchObject({ type: "waveStarted", wave: 1 });
    expect(engine.getState().wave).toBe(1);
    expect(engine.getState().waveActive).toBe(true);

    const again = engine.startWave();
    expect(collect(again, "waveStarted")).toHaveLength(0);
    expect(engine.getState().wave).toBe(1);
  });

  it("clears a wave when the field empties and awards the bonus", () => {
    const engine = new GameEngine(makeConfig({ waves: GAME_CONFIG.waves.slice(0, 2) }));
    engine.start();
    engine.startWave(); // wave 1: 6 grunts, no towers -> all leak, field empties
    let cleared: GameEvent | undefined;
    for (let i = 0; i < 20000 && !cleared; i++) {
      const events = engine.update(0.1);
      cleared = collect(events, "waveCleared")[0];
    }
    expect(cleared).toMatchObject({ type: "waveCleared", wave: 1, bonus: GAME_CONFIG.waves[0].reward });
    expect(engine.getState().waveActive).toBe(false);
    expect(engine.getState().money).toBe(GAME_CONFIG.economy.startMoney + GAME_CONFIG.waves[0].reward);
    expect(engine.getState().lives).toBe(GAME_CONFIG.economy.startLives - 6); // every grunt leaked
  });

  it("clears the final wave into stageClear, then continues onto a fresh board", () => {
    // Two tiny waves, plenty of money, strong towers: a guaranteed clear path.
    const config = makeConfig({
      economy: { ...GAME_CONFIG.economy, startMoney: 2000 },
      waves: [
        { groups: [{ type: "grunt", count: 3, interval: 0.5 }], hpMult: 1, reward: 10 },
        { groups: [{ type: "grunt", count: 3, interval: 0.5 }], hpMult: 1, reward: 10 },
      ],
    });
    const engine = new GameEngine(config);
    engine.start();
    engine.placeTower("rail", 2, 3);
    engine.placeTower("rail", 3, 1);
    engine.placeTower("pulse", 1, 3);
    engine.placeTower("pulse", 3, 3);
    engine.startWave(); // wave 1; the loop chains wave 2 below

    let cleared: GameEvent | undefined;
    for (let i = 0; i < 40000 && !cleared; i++) {
      const events = engine.update(0.05);
      if (engine.getState().wave === 1 && !engine.getState().waveActive) engine.startWave();
      cleared = collect(events, "stageCleared")[0];
    }
    expect(cleared).toMatchObject({
      type: "stageCleared",
      stage: 1,
      bonus: GAME_CONFIG.stages.stageClearBonus, // 100 * stage
    });
    expect(engine.getState().phase).toBe("stageClear");
    expect(engine.getState().wave).toBe(2);

    // CONTINUE: fresh board on the next stage; credits/score/kills carry over.
    const pathPoints = (e: GameEngine) => e.getPath().points.map((p) => `${p.x},${p.y}`).join(";");
    const stage1Path = pathPoints(engine);
    const before = engine.getState();
    engine.continueStage();
    const s = engine.getState();
    expect(s.phase).toBe("running");
    expect(s.stage).toBe(2);
    expect(s.wave).toBe(0);
    expect(s.waveActive).toBe(false);
    expect(s.lives).toBe(GAME_CONFIG.economy.startLives);
    expect(s.towers).toHaveLength(0);
    expect(s.enemies).toHaveLength(0);
    expect(s.money).toBe(before.money);
    expect(s.score).toBe(before.score);
    expect(s.kills).toBe(before.kills);
    // Stage 2 runs a different path from the pool.
    expect(pathPoints(engine)).not.toBe(stage1Path);
    // CONTINUE is inert outside the stageClear phase.
    engine.continueStage();
    expect(engine.getState().stage).toBe(2);
  });

  it("loses when lives reach zero", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startLives: 2 }, waves: GAME_CONFIG.waves.slice(0, 1) }),
    );
    engine.start();
    engine.startWave();
    let lost: GameEvent | undefined;
    for (let i = 0; i < 20000 && !lost; i++) {
      const events = engine.update(0.1);
      lost = collect(events, "lost")[0];
    }
    expect(lost).toMatchObject({ type: "lost" });
    expect(engine.getState().phase).toBe("lost");
    expect(engine.getState().lives).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Loop robustness                                                      */
/* ------------------------------------------------------------------ */

describe("loop robustness", () => {
  it("ignores invalid delta times", () => {
    const engine = new GameEngine();
    engine.start();
    const enemy = spawnEnemy(engine, "grunt", 0);
    engine.update(NaN);
    engine.update(-5);
    engine.update(Infinity);
    expect(enemy.dist).toBe(0);
    expect(engine.getState().time).toBe(0);
  });

  it("freezes the simulation while paused", () => {
    const engine = new GameEngine();
    engine.start();
    const enemy = spawnEnemy(engine, "grunt", 0);
    engine.togglePause();
    expect(engine.getState().phase).toBe("paused");
    engine.update(1);
    expect(enemy.dist).toBe(0);
    engine.togglePause();
    expect(engine.getState().phase).toBe("running");
    engine.update(1); // clamped to MAX_STEP internally
    expect(enemy.dist).toBeCloseTo(GAME_CONFIG.enemies.grunt.speed * 0.1, 6);
  });

  it("moves enemies at the same speed regardless of frame rate", () => {
    // Same simulated time, different step sizes: travelled distance must match.
    function travel(stepSize: number): number {
      const engine = new GameEngine();
      engine.start();
      const enemy = spawnEnemy(engine, "grunt", 0);
      const total = 10; // seconds
      for (let t = 0; t < total - 1e-9; t += stepSize) engine.update(stepSize);
      return enemy.dist;
    }
    const slow = travel(1 / 20);
    const fast = travel(1 / 144);
    const expected = GAME_CONFIG.enemies.grunt.speed * 10;
    expect(Math.abs(slow - expected)).toBeLessThan(0.5);
    expect(Math.abs(fast - expected)).toBeLessThan(0.5);
    expect(Math.abs(slow - fast)).toBeLessThan(0.5);
  });

  it("restart resets everything into a playable state", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }));
    engine.start();
    engine.startWave();
    engine.placeTower("pulse", 6, 5);
    engine.restart();
    const s = engine.getState();
    expect(s.phase).toBe("running");
    expect(s.wave).toBe(0);
    expect(s.waveActive).toBe(false);
    expect(s.money).toBe(engine.getConfig().economy.startMoney);
    expect(s.lives).toBe(engine.getConfig().economy.startLives);
    expect(s.towers).toHaveLength(0);
    expect(s.enemies).toHaveLength(0);
    expect(s.kills).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* HUD subscription                                                     */
/* ------------------------------------------------------------------ */

describe("HUD subscription", () => {
  it("notifies only when HUD-relevant state changes", () => {
    const engine = new GameEngine();
    let calls = 0;
    const unsubscribe = engine.subscribe(() => {
      calls++;
    });
    engine.start(); // phase change -> notify
    expect(calls).toBe(1);
    engine.update(0.016); // nothing HUD-visible changes -> silent
    expect(calls).toBe(1);
    engine.placeTower("pulse", 6, 5); // money change -> notify
    expect(calls).toBe(2);
    unsubscribe();
    engine.restart(); // no more notifications after unsubscribe
    expect(calls).toBe(2);
  });
});

/* ------------------------------------------------------------------ */
/* Barricades                                                           */
/* ------------------------------------------------------------------ */

describe("barricades", () => {
  it("go on the path only; turrets are rejected from it", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }),
    );
    engine.start();

    // A barricade off the path is rejected.
    let events = engine.placeTower("barricade", 6, 5);
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "onPath" });
    expect(engine.getState().towers).toHaveLength(0);

    // A barricade on the path is placed and starts at full HP.
    events = engine.placeTower("barricade", 2, 2);
    expect(collect(events, "towerPlaced")).toHaveLength(1);
    const wall = engine.getState().towers[0];
    expect(wall.hp).toBe(GAME_CONFIG.towers.barricade.levels[0].maxHp);
    expect(engine.getState().money).toBe(1000 - GAME_CONFIG.towers.barricade.cost);

    // A turret on the path is rejected.
    events = engine.placeTower("pulse", 1, 2);
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "offPath" });
    expect(engine.getState().towers).toHaveLength(1);
    expect(engine.getState().money).toBe(1000 - GAME_CONFIG.towers.barricade.cost);
  });

  it("blocks enemies on the path and takes damage while blocked", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }),
    );
    engine.start();
    engine.placeTower("barricade", 2, 2); // path cell index 2 -> wall edge at dist 78
    const wall = engine.getState().towers[0];
    const maxHp = GAME_CONFIG.towers.barricade.levels[0].maxHp ?? 0;
    const enemy = spawnEnemy(engine, "grunt", 0);

    for (let i = 0; i < 200 && (wall.hp ?? 0) >= maxHp; i++) engine.update(0.1);

    // The enemy is clamped exactly at the wall's entry edge...
    expect(enemy.dist).toBeCloseTo(2 * GRID.tile - GRID.tile / 2, 6);
    // ...and is chewing through the barricade (grunt attack 12/s).
    expect(wall.hp ?? 0).toBeLessThan(maxHp);
    expect(enemy.alive).toBe(true);
    expect(engine.getState().lives).toBe(GAME_CONFIG.economy.startLives);
  });

  it("destroys the barricade, emits the event, and lets enemies through", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }),
    );
    engine.start();
    engine.placeTower("barricade", 2, 2);
    spawnEnemy(engine, "grunt", 0);

    const events: GameEvent[] = [];
    let destroyed = false;
    for (let i = 0; i < 400 && !destroyed; i++) {
      events.push(...engine.update(0.1));
      destroyed = collect(events, "barricadeDestroyed").length > 0;
    }
    expect(destroyed).toBe(true);
    expect(engine.getState().towers).toHaveLength(0);

    // The freed enemy walks on past the destroyed wall.
    const enemy = engine.getState().enemies[0];
    for (let i = 0; i < 50; i++) engine.update(0.1);
    expect(enemy.dist).toBeGreaterThan(2 * GRID.tile - GRID.tile / 2);
  });

  it("thorns damage enemies that chew the barricade", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }),
    );
    engine.start();
    engine.placeTower("barricade", 2, 2);
    const wall = engine.getState().towers[0];
    wall.level = 2; // level 2: thorns 5, maxHp 300
    wall.hp = GAME_CONFIG.towers.barricade.levels[1].maxHp ?? 0;

    const enemy = spawnEnemy(engine, "grunt", 0); // 70 hp, attack 12
    for (let i = 0; i < 400 && enemy.alive; i++) engine.update(0.1);

    // Thorns (5/s) kill the grunt (~14 s) before it destroys 300 hp (12/s -> 25 s).
    expect(enemy.alive).toBe(false);
    expect(engine.getState().kills).toBe(1);
    expect(engine.getState().towers).toHaveLength(1); // the wall survived
  });

  it("upgrading a barricade restores it to full HP", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 1000 } }),
    );
    engine.start();
    engine.placeTower("barricade", 2, 2);
    const wall = engine.getState().towers[0];
    wall.hp = 10; // damaged
    engine.clickTile(2, 2);
    engine.upgradeSelected();
    expect(wall.level).toBe(2);
    expect(wall.hp).toBe(GAME_CONFIG.towers.barricade.levels[1].maxHp);
  });
});

/* ------------------------------------------------------------------ */
/* Scoring                                                              */
/* ------------------------------------------------------------------ */

describe("scoring", () => {
  it("kills and wave clears add to the score at stage 1", () => {
    // Two waves so clearing wave 1 is a plain wave clear (no stage bonus yet).
    const wave: WaveDef = { groups: [{ type: "grunt", count: 1, interval: 0.5 }], hpMult: 1, reward: 10 };
    const config = makeConfig({
      economy: { ...GAME_CONFIG.economy, startMoney: 400 },
      waves: [wave, { ...wave, reward: 12 }],
    });
    const engine = new GameEngine(config);
    engine.start();
    engine.placeTower("rail", 2, 3);
    engine.startWave();
    for (let i = 0; i < 200 && engine.getState().waveActive; i++) engine.update(0.05);
    expect(engine.getState().kills).toBe(1);
    // Kill reward (8) + wave bonus (10); stage 1 multipliers are 1.
    expect(engine.getState().score).toBe(GAME_CONFIG.enemies.grunt.reward + 10);
  });

  it("breaches deduct score, floored at zero", () => {
    const engine = new GameEngine(
      makeConfig({
        economy: { ...GAME_CONFIG.economy, startLives: 3 },
        waves: GAME_CONFIG.waves.slice(0, 1),
      }),
    );
    engine.start();
    engine.startWave(); // 6 grunts, no towers -> they leak
    for (let i = 0; i < 20000 && engine.getState().phase === "running"; i++) engine.update(0.1);
    expect(engine.getState().phase).toBe("lost");
    expect(engine.getState().lives).toBe(0);
    // Each leak deducts reward * breachPenaltyMult from 0 -> stays 0.
    expect(engine.getState().score).toBe(0);
  });

  it("breach penalty scales with the stage reward multiplier", () => {
    const engine = new GameEngine(makeConfig({ economy: { ...GAME_CONFIG.economy, startLives: 20 } }));
    engine.start();
    engine.getState().stage = 2;
    engine.getState().score = 1000; // headroom so the deduction is visible
    spawnEnemy(engine, "grunt", engine.getPath().totalLength - 1);
    for (let i = 0; i < 10 && engine.getState().score === 1000; i++) engine.update(0.1);
    const expected = Math.round(
      GAME_CONFIG.enemies.grunt.reward *
        (1 + GAME_CONFIG.stages.rewardScalePerStage * 1) *
        GAME_CONFIG.scoring.breachPenaltyMult,
    );
    expect(engine.getState().score).toBe(1000 - expected);
  });
});

/* ------------------------------------------------------------------ */
/* Endless stage scaling                                                */
/* ------------------------------------------------------------------ */

describe("endless stage scaling", () => {
  it("scales enemy HP and speed with the stage", () => {
    const engine = new GameEngine(makeConfig({ waves: GAME_CONFIG.waves.slice(0, 1) }));
    engine.start();
    engine.getState().stage = 2; // hp x1.18, speed x1.02 (under the 1.3 cap)
    engine.startWave();
    for (let i = 0; i < 10 && engine.getState().enemies.length === 0; i++) engine.update(0.1);
    const enemy = engine.getState().enemies[0];
    const grunt = GAME_CONFIG.enemies.grunt;
    expect(enemy.maxHp).toBe(
      Math.round(grunt.hp * GAME_CONFIG.waves[0].hpMult * GAME_CONFIG.stages.hpScaleBase),
    );
    const speedMult = Math.min(GAME_CONFIG.stages.speedScaleCap, GAME_CONFIG.stages.speedScaleBase);
    // The enemy moves on its spawn frame (spawn runs before move).
    expect(enemy.dist).toBeCloseTo(grunt.speed * speedMult * 0.1, 6);
  });

  it("adds enemies per spawn group, capped", () => {
    const engine = new GameEngine(makeConfig({ waves: GAME_CONFIG.waves.slice(0, 1) }));
    engine.start();
    engine.getState().stage = 7; // count bonus min(6 * 1, 6) = 6 extra per group
    engine.startWave();
    // Wave 1 has one group of 6 -> 12 queued.
    expect(engine.getState().spawnGroups[0].remaining).toBe(6 + 6);
  });
});

/* ------------------------------------------------------------------ */
/* Hull repair                                                          */
/* ------------------------------------------------------------------ */

describe("hull repair", () => {
  it("repairs all damaged hull for the escalating cost", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 500 } }),
    );
    engine.start();
    engine.startWave(); // 6 grunts, no towers -> they leak
    // Let three breaches land (hull 20 -> 17), then repair mid-wave.
    for (let i = 0; i < 20000 && engine.getState().lives > 17; i++) engine.update(0.1);
    expect(engine.getState().lives).toBe(17);

    const events = engine.repairHull();
    expect(collect(events, "hullRepaired")[0]).toMatchObject({
      type: "hullRepaired",
      repaired: 3,
      cost: GAME_CONFIG.repair.baseCost, // first purchase of the stage
      hullLeft: GAME_CONFIG.economy.startLives,
    });
    expect(engine.getState().lives).toBe(GAME_CONFIG.economy.startLives);
    expect(engine.getState().money).toBe(500 - GAME_CONFIG.repair.baseCost);
    expect(engine.getState().repairs).toBe(1);
    expect(engine.getHudData().message?.text).toBe("Hull integrity restored");
    expect(engine.getHudData().repairCost).toBe(
      GAME_CONFIG.repair.baseCost + GAME_CONFIG.repair.costStep,
    );
  });

  it("each further repair costs more; an intact hull is a safe no-op", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 500 } }),
    );
    engine.start();

    // Intact hull: nothing to repair — feedback message only, no charge.
    const noop = engine.repairHull();
    expect(collect(noop, "hullRepaired")).toHaveLength(0);
    expect(engine.getState().money).toBe(500);
    expect(engine.getState().repairs).toBe(0);
    expect(engine.getHudData().message?.text).toContain("full integrity");

    // Damage the hull directly, then repair twice: base cost, then +costStep.
    engine.getState().lives = 15;
    engine.repairHull();
    expect(engine.getState().money).toBe(500 - GAME_CONFIG.repair.baseCost);
    expect(engine.getState().repairs).toBe(1);
    expect(engine.getHudData().repairCost).toBe(
      GAME_CONFIG.repair.baseCost + GAME_CONFIG.repair.costStep,
    );

    engine.getState().lives = 10;
    const events = engine.repairHull();
    expect(collect(events, "hullRepaired")[0]).toMatchObject({
      repaired: 10,
      cost: GAME_CONFIG.repair.baseCost + GAME_CONFIG.repair.costStep,
      hullLeft: GAME_CONFIG.economy.startLives,
    });
    expect(engine.getState().money).toBe(
      500 - GAME_CONFIG.repair.baseCost - (GAME_CONFIG.repair.baseCost + GAME_CONFIG.repair.costStep),
    );
    expect(engine.getState().repairs).toBe(2);
  });

  it("refuses repairs without funds and after the game ends", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 10 } }),
    );
    engine.start();
    engine.getState().lives = 15; // damaged

    // Cost 40 > 10 credits: invalid feedback, state untouched.
    const events = engine.repairHull();
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "insufficientFunds" });
    expect(engine.getState().money).toBe(10);
    expect(engine.getState().lives).toBe(15);
    expect(engine.getState().repairs).toBe(0);

    // After the game ends, repairs are refused like every other action.
    engine.getState().phase = "lost";
    const late = engine.repairHull();
    expect(collect(late, "invalid")[0]).toMatchObject({ type: "invalid", reason: "wrongPhase" });
    expect(engine.getState().repairs).toBe(0);
  });

  it("resets the repair counter when a new stage begins", () => {
    const engine = new GameEngine(
      makeConfig({ economy: { ...GAME_CONFIG.economy, startMoney: 500 } }),
    );
    engine.start();
    engine.getState().lives = 10;
    engine.repairHull(); // base cost spent, repairs = 1
    expect(engine.getHudData().repairCost).toBe(
      GAME_CONFIG.repair.baseCost + GAME_CONFIG.repair.costStep,
    );

    // Force the stage-clear transition the way a real clear would.
    engine.getState().phase = "stageClear";
    engine.continueStage();
    expect(engine.getState().repairs).toBe(0);
    expect(engine.getHudData().repairCost).toBe(GAME_CONFIG.repair.baseCost);
  });
});