"use client";

/**
 * GameOverlay — full-board overlays for the ready, paused, stage-clear,
 * won and lost states, each with the appropriate action button.
 */

import type { UiState } from "@/game/types";

interface GameOverlayProps {
  ui: UiState;
  onStart: () => void;
  onResume: () => void;
  onNextStage: () => void;
  onRestart: () => void;
}

export function GameOverlay({ ui, onStart, onResume, onNextStage, onRestart }: GameOverlayProps) {
  if (ui.phase === "running") return null;

  if (ui.phase === "ready") {
    return (
      <div className="overlay">
        <div className="overlay-card">
          <h1>Tower Defense</h1>
          <p>
            Enemies follow the path to your exit. Build towers beside the path,
            earn money for every kill, and clear all {ui.totalStages} stages —
            12 waves each.
          </p>
          <button type="button" className="btn btn-primary btn-large" onClick={onStart}>
            Start game
          </button>
        </div>
      </div>
    );
  }

  if (ui.phase === "paused") {
    return (
      <div className="overlay">
        <div className="overlay-card">
          <h1>Paused</h1>
          <button type="button" className="btn btn-primary btn-large" onClick={onResume}>
            Resume
          </button>
        </div>
      </div>
    );
  }

  if (ui.phase === "stage-clear") {
    return (
      <div className="overlay">
        <div className="overlay-card">
          <h1>Stage {ui.stageIndex + 1} cleared!</h1>
          <p>
            {ui.nextStageName ?? "The next stage"} awaits — a new path and new
            waves. Build your defense again with fresh resources; your towers
            don't carry over.
          </p>
          <button type="button" className="btn btn-primary btn-large" onClick={onNextStage}>
            Next stage
          </button>
        </div>
      </div>
    );
  }

  const won = ui.phase === "won";
  return (
    <div className="overlay">
      <div className="overlay-card">
        <h1>{won ? "Victory!" : "Defeat"}</h1>
        <p>
          {won
            ? `You cleared all ${ui.totalStages} stages with ${ui.lives} lives to spare.`
            : `The enemies broke through on stage ${ui.stageIndex + 1}, wave ${ui.wave}. Better luck next run.`}
        </p>
        <p className="muted">
          {ui.kills} kills · {ui.leaked} leaks
        </p>
        <button type="button" className="btn btn-primary btn-large" onClick={onRestart}>
          {won ? "Play again" : "Try again"}
        </button>
      </div>
    </div>
  );
}