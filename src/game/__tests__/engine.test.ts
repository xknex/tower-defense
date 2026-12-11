/**
 * Engine tests — targeting, damage, economy, wave progression, win/lose,
 * invalid-placement handling, pause/restart, HUD subscription and
 * frame-rate independence. All pure logic; no DOM involved.
 */

import { describe, expect, it } from "vitest";
import { GAME_CONFIG, type GameConfig } from "@/game/config";
import { GameEngine } from "@/game/engine";
import type { Enemy, GameEvent } from "@/game/types";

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

    let events = engine.placeTower("pulse", 2, 2); // on the path
    expect(collect(events, "invalid")[0]).toMatchObject({ type: "invalid", reason: "onPath" });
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

  it("wins after the final wave is cleared", () => {
    // Two tiny waves, plenty of money, strong towers: a guaranteed win path.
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

    let won: GameEvent | undefined;
    for (let i = 0; i < 40000 && !won; i++) {
      const events = engine.update(0.05);
      if (engine.getState().wave === 1 && !engine.getState().waveActive) engine.startWave();
      won = collect(events, "won")[0];
    }
    expect(won).toMatchObject({ type: "won" });
    expect(engine.getState().phase).toBe("won");
    expect(engine.getState().wave).toBe(2);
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