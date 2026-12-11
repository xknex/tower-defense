"use client";

/**
 * useGameEngine — the single bridge between the pure game logic and React.
 *
 * Responsibilities:
 *  - Own one GameEngine instance for the lifetime of the component.
 *  - Mirror HUD-relevant engine state into React state via the engine's
 *    subscribe() channel (signature-gated, so React re-renders only when
 *    something visible actually changed).
 *  - Own the audio instance: create once, dispose on unmount (no leaks).
 *  - Map engine GameEvents to procedural sound names. This is the ONLY place
 *    logic and audio meet; the engine itself never imports audio.
 *  - Wrap every action so the AudioContext is unlocked from a real user
 *    gesture before the corresponding sound plays.
 *  - Own the keyboard shortcuts (additive to the mouse): 1-5 arm turret
 *    types, U upgrade, S sell, R hull repair, Esc disarm.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { GAME_CONFIG, TOWER_ORDER } from "@/game/config";
import { GameEngine } from "@/game/engine";
import { createAudio, type GameAudio } from "@/game/audio";
import type { GameEvent, HudData, SoundName, TowerId } from "@/game/types";

/** Which sound (if any) each tower type plays when it fires. */
const FIRE_SOUND: Record<TowerId, SoundName | null> = {
  pulse: "towerFirePulse",
  cannon: "towerFireCannon",
  frost: null, // aura towers never fire
  rail: "towerFireRail",
  barricade: null, // structures never fire
};

export interface GameEngineApi {
  engine: GameEngine;
  hud: HudData;
  /** Tower type armed for placement, or null. */
  armedTower: TowerId | null;
  muted: boolean;
  /** Board click at a grid cell (placement or selection). */
  boardClick(col: number, row: number): void;
  /** Arm/disarm a tower type from the panel. */
  toggleArmed(type: TowerId): void;
  start(): void;
  togglePause(): void;
  restart(): void;
  /** stageClear -> running: fresh board, next stage; credits/score carry. */
  continueStage(): void;
  startWave(): void;
  upgradeSelected(): void;
  sellSelected(): void;
  /** Repair all hull damage; the cost rises with each purchase this stage. */
  repairHull(): void;
  toggleMute(): void;
}

export function useGameEngine(): GameEngineApi {
  // One engine per component instance. Lazy init keeps it stable across renders.
  const engineRef = useRef<GameEngine | null>(null);
  if (engineRef.current === null) {
    engineRef.current = new GameEngine(GAME_CONFIG);
  }
  const engine = engineRef.current;

  const audioRef = useRef<GameAudio | null>(null);
  const [hud, setHud] = useState<HudData>(() => engine.getHudData());
  const [armedTower, setArmedTower] = useState<TowerId | null>(null);
  const [muted, setMuted] = useState<boolean>(() => GAME_CONFIG.audio.muted);

  /* Mirror engine state into React (only when the HUD signature changes). */
  useEffect(() => {
    setHud(engine.getHudData());
    return engine.subscribe(() => setHud(engine.getHudData()));
  }, [engine]);

  /* Audio lifecycle: create once, dispose on unmount. */
  useEffect(() => {
    const audio = createAudio(GAME_CONFIG.audio);
    audioRef.current = audio;
    return () => {
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  /** Play the sounds matching a batch of engine events. Silent if no audio. */
  const handleEvents = useCallback((events: GameEvent[]) => {
    const audio = audioRef.current;
    if (!audio) return;
    for (const event of events) {
      switch (event.type) {
        case "towerPlaced":
          audio.play("towerPlace");
          break;
        case "towerUpgraded":
          audio.play("upgrade");
          break;
        case "towerSold":
          audio.play("sell");
          break;
        case "towerFired": {
          const name = FIRE_SOUND[event.towerType];
          if (name) audio.play(name);
          break;
        }
        case "enemyDied":
          audio.play("enemyDeath");
          break;
        case "lifeLost":
          audio.play("lifeLost");
          break;
        case "hullRepaired":
          audio.play("repair");
          break;
        case "waveStarted":
          audio.play("waveStart");
          break;
        case "invalid":
          audio.play("invalid");
          break;
        case "stageCleared":
          audio.play("stageClear");
          break;
        case "barricadeDestroyed":
          audio.play("barricadeDestroyed");
          break;
        case "lost":
          audio.play("lose");
          break;
        case "waveCleared":
          break; // no distinct cue; the waveStart of the next wave covers pacing
      }
    }
  }, []);

  /** Audio may only be created inside a user gesture. */
  const unlockAudio = useCallback(() => {
    audioRef.current?.unlock();
  }, []);

  /* ------------------------------------------------------------ */
  /* Actions (all user-gesture driven)                             */
  /* ------------------------------------------------------------ */

  const boardClick = useCallback(
    (col: number, row: number) => {
      unlockAudio();
      const onTile = engine.getState().towers.find((t) => t.col === col && t.row === row);
      if (onTile) {
        // Clicking a tower always selects it (and disarms placement).
        engine.clickTile(col, row);
        setArmedTower(null);
        return;
      }
      if (armedTower !== null) {
        // Attempt placement; invalid results emit feedback, never throw.
        handleEvents(engine.placeTower(armedTower, col, row));
        // Stay armed on success so the player can place several in a row.
      } else {
        engine.clickTile(col, row); // clears any selection
      }
    },
    [armedTower, engine, handleEvents, unlockAudio],
  );

  const toggleArmed = useCallback(
    (type: TowerId) => {
      unlockAudio();
      setArmedTower((prev) => (prev === type ? null : type));
    },
    [unlockAudio],
  );

  const start = useCallback(() => {
    unlockAudio();
    engine.start();
  }, [engine, unlockAudio]);

  const togglePause = useCallback(() => {
    unlockAudio();
    engine.togglePause();
  }, [engine, unlockAudio]);

  const restart = useCallback(() => {
    unlockAudio();
    engine.restart();
    setArmedTower(null);
  }, [engine, unlockAudio]);

  const continueStage = useCallback(() => {
    unlockAudio();
    engine.continueStage();
    setArmedTower(null); // fresh board — nothing carried to re-arm
  }, [engine, unlockAudio]);

  const startWave = useCallback(() => {
    unlockAudio();
    handleEvents(engine.startWave());
  }, [engine, handleEvents, unlockAudio]);

  const upgradeSelected = useCallback(() => {
    unlockAudio();
    handleEvents(engine.upgradeSelected());
  }, [engine, handleEvents, unlockAudio]);

  const sellSelected = useCallback(() => {
    unlockAudio();
    handleEvents(engine.sellSelected());
  }, [engine, handleEvents, unlockAudio]);

  const repairHull = useCallback(() => {
    unlockAudio();
    handleEvents(engine.repairHull());
  }, [engine, handleEvents, unlockAudio]);

  const toggleMute = useCallback(() => {
    unlockAudio();
    setMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, [unlockAudio]);

  /* Keyboard shortcuts — additive to the mouse. Keys call the same engine
   * actions the buttons call, so the fail-safe guards (wrong phase, no
   * selection, insufficient funds) produce identical feedback. Modifier
   * combos and auto-repeat are ignored so browser/OS shortcuts keep working. */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const key = event.key.toLowerCase();
      if (key === "escape") {
        setArmedTower(null);
        return;
      }
      const slot = Number(key);
      if (Number.isInteger(slot) && slot >= 1 && slot <= TOWER_ORDER.length) {
        toggleArmed(TOWER_ORDER[slot - 1]);
        return;
      }
      if (key === "u") upgradeSelected();
      else if (key === "s") sellSelected();
      else if (key === "r") repairHull();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleArmed, upgradeSelected, sellSelected, repairHull]);

  return {
    engine,
    hud,
    armedTower,
    muted,
    boardClick,
    toggleArmed,
    start,
    togglePause,
    restart,
    continueStage,
    startWave,
    upgradeSelected,
    sellSelected,
    repairHull,
    toggleMute,
  };
}