"use client";

/**
 * HUD — lives, money, wave counter and the phase controls
 * (Start Wave, Pause/Resume, Restart).
 */

import type { UiState } from "@/game/types";

interface HudProps {
  ui: UiState;
  muted: boolean;
  onStartWave: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onRestart: () => void;
}

export function Hud({ ui, muted, onStartWave, onTogglePause, onToggleMute, onRestart }: HudProps) {
  const canStartWave = ui.phase === "running" && !ui.waveInProgress;
  const canPause = ui.phase === "running" || ui.phase === "paused";

  return (
    <header className="hud">
      <div className="hud-stats">
        <span className="stat" title="Lives">
          <span className="stat-icon lives">♥</span> {ui.lives}
        </span>
        <span className="stat" title="Money">
          <span className="stat-icon money">$</span> {ui.money}
        </span>
        <span className="stat" title="Stage">
          Stage {ui.stageIndex + 1}/{ui.totalStages} · {ui.stageName}
        </span>
        <span className="stat" title="Wave">
          Wave {ui.wave}/{ui.totalWaves}
          {ui.waveInProgress ? " · incoming" : ""}
        </span>
        <span className="stat muted" title="Kills / leaks">
          {ui.kills} killed · {ui.leaked} leaked
        </span>
      </div>

      <div className="hud-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onStartWave}
          disabled={!canStartWave}
        >
          {ui.wave === 0 ? "Start Wave 1" : `Start Wave ${ui.wave + 1}`}
        </button>
        <button
          type="button"
          className="btn"
          onClick={onTogglePause}
          disabled={!canPause}
        >
          {ui.phase === "paused" ? "Resume" : "Pause"}
        </button>
        {ui.phase !== "ready" && (
          <button type="button" className="btn btn-danger" onClick={onRestart}>
            Restart
          </button>
        )}
        <button
          type="button"
          className="btn btn-icon"
          onClick={onToggleMute}
          aria-pressed={muted}
          title={muted ? "Unmute (sound effects off)" : "Mute (sound effects on)"}
        >
          <span aria-hidden="true">{muted ? "🔇" : "🔊"}</span>
          <span className="sr-only">{muted ? "Unmute" : "Mute"}</span>
        </button>
      </div>
    </header>
  );
}