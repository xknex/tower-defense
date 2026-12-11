"use client";

/**
 * Hud — the top status bar: stage / wave / score / lives / credits / kills,
 * transient feedback messages, and the mute toggle. Pure presentation; all
 * values come from the HudData snapshot. Colors follow the gallery's
 * terminal-HUD language: cyan labels, amber values, monospace type,
 * chamfered panel.
 */

import type { HudData } from "@/game/types";

interface HudProps {
  hud: HudData;
  muted: boolean;
  onToggleMute(): void;
}

export default function Hud({ hud, muted, onToggleMute }: HudProps) {
  const livesLow = hud.lives <= 5;
  return (
    <div className="hud chamfer" role="status">
      <div className="hud-stats">
        <div className="hud-stat">
          <span className="hud-label">STAGE</span>
          <span className="hud-value hud-cyan">{hud.stage}</span>
        </div>
        <div className="hud-stat">
          <span className="hud-label">WAVE</span>
          <span className="hud-value hud-cyan">
            {hud.wave === 0 ? "—" : hud.wave}
            <span className="hud-dim">/{hud.waveTotal}</span>
          </span>
        </div>
        <div className="hud-stat">
          <span className="hud-label">SCORE</span>
          <span className="hud-value hud-amber">{hud.score}</span>
        </div>
        <div className="hud-stat">
          <span className="hud-label">LIVES</span>
          <span className={`hud-value ${livesLow ? "hud-red" : "hud-green"}`}>{hud.lives}</span>
        </div>
        <div className="hud-stat">
          <span className="hud-label">CREDITS</span>
          <span className="hud-value hud-amber">{hud.money}</span>
        </div>
        <div className="hud-stat">
          <span className="hud-label">KILLS</span>
          <span className="hud-value hud-dim">{hud.kills}</span>
        </div>
      </div>

      <div className="hud-message" aria-live="polite">
        {hud.message ? (
          <span className={hud.message.kind === "error" ? "hud-red" : "hud-cyan"}>{hud.message.text}</span>
        ) : null}
      </div>

      <button
        type="button"
        className={`btn btn-icon ${muted ? "btn-muted" : ""}`}
        onClick={onToggleMute}
        aria-pressed={muted}
        title={muted ? "Unmute" : "Mute"}
      >
        {muted ? "SND:OFF" : "SND:ON"}
      </button>
    </div>
  );
}