"use client";

/**
 * useGameEngine — bridges the pure game engine to React.
 *
 * - Creates the engine once per mount.
 * - Runs a requestAnimationFrame loop with delta-time updates.
 * - Renders the canvas imperatively (no React re-render per frame).
 * - Syncs an immutable UI snapshot to React state only when it changes.
 * - Cleans up the animation frame and timers on unmount (no leaks).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { soundFx, type SoundName } from "@/game/audio";
import { GameEngine } from "@/game/engine";
import { renderFrame } from "@/game/renderer";
import type { CommandResult, FailReason, GameEvent, TowerTypeId, UiState } from "@/game/types";

export interface Feedback {
  kind: "error" | "info";
  text: string;
}

/** localStorage key for the persisted mute preference. */
const MUTE_STORAGE_KEY = "td-muted";

/** Map an engine event to the sound effect it should trigger (null = none). */
function soundNameFor(event: GameEvent): SoundName | null {
  switch (event.type) {
    case "shoot":
      return `shoot-${event.towerType}`;
    case "kill":
      return event.enemyType === "boss" ? "kill-boss" : "kill";
    case "leak":
      return "leak";
    case "bossSpawn":
      return "bossSpawn";
    case "waveStart":
      return "waveStart";
    case "waveClear":
      return "waveClear";
    case "stageClear":
      return "stageClear";
    case "won":
      return "won";
    case "lost":
      return "lost";
    case "build":
      return "build";
    case "upgrade":
      return "upgrade";
    case "sell":
      return "sell";
    case "invalid":
      return "invalid";
  }
}

/** Engine-event → sound bridge. Module-level so it stays referentially
 *  stable across re-renders (the engine listener is wired once). */
function dispatchGameEvent(event: GameEvent): void {
  const name = soundNameFor(event);
  if (name) soundFx.play(name);
}

/** Human-readable text for each command failure reason. */
const REASON_TEXT: Record<FailReason, string> = {
  "not-started": "Start the game first.",
  "wrong-phase": "Not possible right now.",
  "out-of-bounds": "Outside the board.",
  "on-path": "You can't build on the enemy path.",
  occupied: "A tower already stands here.",
  "insufficient-funds": "Not enough money.",
  "max-level": "This tower is already at max level.",
  "not-found": "Tower not found.",
  "wave-in-progress": "A wave is already in progress.",
  "no-waves-left": "No waves left.",
};

/** Field-by-field comparison so React re-renders only on visible changes. */
function uiEquals(a: UiState, b: UiState): boolean {
  if (
    a.phase !== b.phase ||
    a.stageIndex !== b.stageIndex ||
    a.totalStages !== b.totalStages ||
    a.stageName !== b.stageName ||
    a.nextStageName !== b.nextStageName ||
    a.lives !== b.lives ||
    a.money !== b.money ||
    a.wave !== b.wave ||
    a.totalWaves !== b.totalWaves ||
    a.waveInProgress !== b.waveInProgress ||
    a.kills !== b.kills ||
    a.leaked !== b.leaked ||
    a.placingType !== b.placingType
  ) {
    return false;
  }
  const sa = a.selectedTower;
  const sb = b.selectedTower;
  if (sa === null || sb === null) return sa === sb;
  return (
    sa.id === sb.id &&
    sa.typeId === sb.typeId &&
    sa.level === sb.level &&
    sa.upgradeCost === sb.upgradeCost &&
    sa.sellValue === sb.sellValue
  );
}

export function useGameEngine() {
  const engineRef = useRef<GameEngine | null>(null);
  if (!engineRef.current) engineRef.current = new GameEngine({}, dispatchGameEvent);
  const engine = engineRef.current;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ui, setUi] = useState<UiState>(() => engine.getUiState());
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [muted, setMuted] = useState(false);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Restore the persisted mute preference (client-only; SSR-safe).
  useEffect(() => {
    try {
      if (localStorage.getItem(MUTE_STORAGE_KEY) === "1") {
        soundFx.setMuted(true);
        setMuted(true);
      }
    } catch {
      // Storage unavailable (private mode etc.) — start unmuted.
    }
  }, []);

  // Browsers require a user gesture before audio can play: unlock the
  // AudioContext on the first pointer/key interaction, then stop listening.
  useEffect(() => {
    const unlock = () => {
      soundFx.unlock();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundFx.setMuted(next);
      try {
        localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Non-fatal: mute simply won't persist.
      }
      return next;
    });
  }, []);

  const showFeedback = useCallback((fb: Feedback | null) => {
    setFeedback(fb);
    if (feedbackTimer.current !== null) clearTimeout(feedbackTimer.current);
    feedbackTimer.current =
      fb !== null ? setTimeout(() => setFeedback(null), 2600) : null;
  }, []);

  /** Show feedback for failed commands; returns whether the command succeeded. */
  const handleResult = useCallback(
    (result: CommandResult): boolean => {
      if (!result.ok && result.reason) {
        showFeedback({ kind: "error", text: REASON_TEXT[result.reason] });
        return false;
      }
      return true;
    },
    [showFeedback],
  );

  // -------------------------------------------------------------------------
  // Game loop: update → render → sync UI snapshot. Fully cleaned up on unmount.
  // -------------------------------------------------------------------------
  useEffect(() => {
    let rafId = 0;
    let last = performance.now();
    let disposed = false;

    const loop = (now: number) => {
      if (disposed) return;
      const dt = (now - last) / 1000;
      last = now;

      try {
        engine.update(dt);
        const canvas = canvasRef.current;
        const ctx = canvas ? canvas.getContext("2d") : null;
        if (ctx) {
          renderFrame(ctx, engine.getState(), engine.getPath(), engine.getConfig());
        }
      } catch {
        // Fail safe: never crash the loop. Pause and surface the problem.
        engine.pause();
        showFeedback({ kind: "error", text: "Unexpected error — game paused." });
      }

      const next = engine.getUiState();
      setUi((prev) => (uiEquals(prev, next) ? prev : next));

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
    };
  }, [engine, showFeedback]);

  // Clear any pending feedback timer on unmount.
  useEffect(() => {
    return () => {
      if (feedbackTimer.current !== null) clearTimeout(feedbackTimer.current);
    };
  }, []);

  // -------------------------------------------------------------------------
  // Commands (wrapped so failures produce user-visible feedback)
  // -------------------------------------------------------------------------
  const start = useCallback(() => {
    handleResult(engine.start());
  }, [engine, handleResult]);

  const togglePause = useCallback(() => {
    handleResult(engine.togglePause());
  }, [engine, handleResult]);

  const restart = useCallback(() => {
    engine.restart();
    showFeedback(null);
  }, [engine, showFeedback]);

  const nextStage = useCallback(() => {
    handleResult(engine.nextStage());
    showFeedback(null);
  }, [engine, handleResult, showFeedback]);

  const startWave = useCallback(() => {
    handleResult(engine.startWave());
  }, [engine, handleResult]);

  const setPlacing = useCallback(
    (typeId: TowerTypeId | null) => {
      engine.setPlacing(typeId);
    },
    [engine],
  );

  const setHover = useCallback(
    (cell: { col: number; row: number } | null) => {
      engine.setHover(cell);
    },
    [engine],
  );

  const clickCell = useCallback(
    (col: number, row: number) => {
      handleResult(engine.clickCell(col, row));
    },
    [engine, handleResult],
  );

  const cancelPlacement = useCallback(() => {
    engine.setPlacing(null);
  }, [engine]);

  const upgradeTower = useCallback(
    (id: number) => {
      handleResult(engine.upgradeTower(id));
    },
    [engine, handleResult],
  );

  const sellTower = useCallback(
    (id: number) => {
      handleResult(engine.sellTower(id));
    },
    [engine, handleResult],
  );

  return {
    engine,
    canvasRef,
    ui,
    feedback,
    muted,
    toggleMute,
    actions: {
      start,
      togglePause,
      restart,
      nextStage,
      startWave,
      setPlacing,
      setHover,
      clickCell,
      cancelPlacement,
      upgradeTower,
      sellTower,
    },
  };
}