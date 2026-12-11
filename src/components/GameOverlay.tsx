"use client";

/**
 * GameOverlay — full-board overlays for the four non-playing states:
 * ready (intro/start), paused, won, lost. Each offers the appropriate action;
 * win and lose offer Restart. Presentation only.
 */

import type { HudData } from "@/game/types";

interface GameOverlayProps {
  hud: HudData;
  onStart(): void;
  onResume(): void;
  onRestart(): void;
}

export default function GameOverlay({ hud, onStart, onResume, onRestart }: GameOverlayProps) {
  if (hud.phase === "running") return null;

  return (
    <div className="overlay">
      {hud.phase === "ready" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title">TOWER DEFENSE</h1>
          <p className="overlay-sub hud-dim">
            Hold the line against {hud.waveTotal} waves. Build towers on the plating beside the neon path —
            they fire automatically. Every enemy that reaches the exit costs a life.
          </p>
          <button type="button" className="btn btn-cyan btn-primary btn-big" onClick={onStart}>
            START
          </button>
        </div>
      )}

      {hud.phase === "paused" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title">PAUSED</h1>
          <div className="overlay-actions">
            <button type="button" className="btn btn-cyan btn-primary" onClick={onResume}>
              RESUME
            </button>
            <button type="button" className="btn btn-red" onClick={onRestart}>
              RESTART
            </button>
          </div>
        </div>
      )}

      {hud.phase === "won" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title overlay-win">VICTORY</h1>
          <p className="overlay-sub hud-dim">
            All {hud.waveTotal} waves repelled. {hud.kills} kills, {hud.lives} lives remaining.
          </p>
          <button type="button" className="btn btn-cyan btn-primary btn-big" onClick={onRestart}>
            PLAY AGAIN
          </button>
        </div>
      )}

      {hud.phase === "lost" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title overlay-lose">DEFEAT</h1>
          <p className="overlay-sub hud-dim">
            The line was breached on wave {hud.wave} of {hud.waveTotal}. {hud.kills} kills.
          </p>
          <button type="button" className="btn btn-cyan btn-primary btn-big" onClick={onRestart}>
            TRY AGAIN
          </button>
        </div>
      )}
    </div>
  );
}