"use client";

/**
 * GameOverlay — full-board overlays for the four non-playing states:
 * ready (intro/start), paused, stageClear, lost. The game is endless: clearing
 * a stage opens CONTINUE (fresh board, credits/score carry), losing ends the
 * run. Presentation only.
 */

import type { HudData } from "@/game/types";

interface GameOverlayProps {
  hud: HudData;
  onStart(): void;
  onResume(): void;
  onRestart(): void;
  onContinue(): void;
}

export default function GameOverlay({ hud, onStart, onResume, onRestart, onContinue }: GameOverlayProps) {
  if (hud.phase === "running") return null;

  return (
    <div className="overlay">
      {hud.phase === "ready" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title">TOWER DEFENSE</h1>
          <p className="overlay-sub hud-dim">
            Hold the line through {hud.waveTotal} waves per stage — endlessly, on a new path each
            stage. Build towers beside the neon path; barricades can block the path itself. Every
            enemy that reaches the exit breaches the hull. Repair the hull with
            credits between waves — every repair costs more than the last.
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

      {hud.phase === "stageClear" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title overlay-win">STAGE {hud.stage} CLEARED</h1>
          <p className="overlay-sub hud-dim">
            Score {hud.score} · {hud.kills} kills. The next stage brings a new path and tougher
            enemies — credits and score carry over, the board resets fresh.
          </p>
          <button type="button" className="btn btn-cyan btn-primary btn-big" onClick={onContinue}>
            CONTINUE
          </button>
        </div>
      )}

      {hud.phase === "lost" && (
        <div className="overlay-card chamfer">
          <h1 className="overlay-title overlay-lose">DEFEAT</h1>
          <p className="overlay-sub hud-dim">
            The hull was breached on stage {hud.stage}, wave {hud.wave} of {hud.waveTotal}. Final
            score {hud.score} · {hud.kills} kills.
          </p>
          <button type="button" className="btn btn-cyan btn-primary btn-big" onClick={onRestart}>
            TRY AGAIN
          </button>
        </div>
      )}
    </div>
  );
}