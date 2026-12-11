"use client";

/**
 * TowerPanel — the bottom control bar (compact redesign).
 *
 * Row 1: five single-line tower buttons — key badge + name + cost — and, only
 *        when something is selected, a compact readout strip with UPGRADE [U]
 *        and SELL [S]. Tower blurbs live in the tooltip only.
 * Row 2: horizontal action row — Start Wave, Pause/Resume, Repair [R], Restart.
 *
 * Buttons stay enabled even when unaffordable — clicking then produces the
 * engine's `invalid` feedback (buzzer + HUD message), which is the required
 * "clear feedback for insufficient funds". Keyboard shortcuts (1-5/U/S/R/Esc)
 * are wired in useGameEngine and call the same actions; the mouse stays primary.
 */

import { ECONOMY, TOWERS, TOWER_ORDER } from "@/game/config";
import type { HudData, TowerId } from "@/game/types";

interface TowerPanelProps {
  hud: HudData;
  armedTower: TowerId | null;
  onToggleArmed(type: TowerId): void;
  onStartWave(): void;
  onTogglePause(): void;
  onRestart(): void;
  onUpgrade(): void;
  onSell(): void;
  onRepair(): void;
}

export default function TowerPanel({
  hud,
  armedTower,
  onToggleArmed,
  onStartWave,
  onTogglePause,
  onRestart,
  onUpgrade,
  onSell,
  onRepair,
}: TowerPanelProps) {
  const selected = hud.selected;
  const waveDone = hud.wave >= hud.waveTotal;

  return (
    <div className="panel chamfer">
      <div className="panel-main">
        <div className="panel-towers">
          {TOWER_ORDER.map((id, index) => {
            const def = TOWERS[id];
            const armed = armedTower === id;
            const affordable = hud.money >= def.cost;
            return (
              <button
                key={id}
                type="button"
                className={`tower-card ${armed ? "tower-card-armed" : ""} ${affordable ? "" : "tower-card-poor"}`}
                onClick={() => onToggleArmed(id)}
                aria-pressed={armed}
                title={def.blurb}
              >
                <span className="kbd">{index + 1}</span>
                <span className="tower-card-name" style={{ color: def.accent }}>
                  {def.name}
                </span>
                <span className="tower-card-cost">{def.cost}cr</span>
              </button>
            );
          })}
        </div>
        {selected && (
          <div className="panel-selected">
            <span className="panel-selected-name" style={{ color: TOWERS[selected.type].accent }}>
              {TOWERS[selected.type].name}
            </span>
            <span className="hud-dim">LV {selected.level}</span>
            {selected.structure ? (
              <>
                <span>
                  HP {selected.structure.hp}/{selected.structure.maxHp}
                </span>
                <span>THORNS {selected.structure.thorns}</span>
              </>
            ) : (
              <>
                <span>DMG {selected.damage}</span>
                <span>RNG {selected.range}</span>
              </>
            )}
            <button
              type="button"
              className="btn btn-amber btn-compact"
              onClick={onUpgrade}
              disabled={selected.upgradeCost === null || !hud.canBuild}
            >
              <span className="kbd">U</span>
              {selected.upgradeCost === null ? "MAX LEVEL" : `UPGRADE ${selected.upgradeCost}cr`}
            </button>
            <button type="button" className="btn btn-compact" onClick={onSell} disabled={!hud.canBuild}>
              <span className="kbd">S</span>
              SELL +{selected.sellValue}cr
            </button>
          </div>
        )}
      </div>

      <div className="panel-controls">
        <button
          type="button"
          className="btn btn-cyan btn-primary"
          onClick={onStartWave}
          disabled={hud.waveActive || waveDone || hud.phase !== "running"}
        >
          {waveDone ? "NO WAVES LEFT" : hud.waveActive ? "WAVE RUNNING" : `START WAVE ${hud.wave + 1}`}
        </button>
        <button
          type="button"
          className="btn"
          onClick={onTogglePause}
          disabled={hud.phase !== "running" && hud.phase !== "paused"}
        >
          {hud.phase === "paused" ? "RESUME" : "PAUSE"}
        </button>
        <button
          type="button"
          className="btn btn-amber"
          onClick={onRepair}
          disabled={!hud.canBuild || hud.lives >= ECONOMY.startLives}
          title={
            hud.lives >= ECONOMY.startLives
              ? "Hull at full integrity"
              : `Repair all hull damage for ${hud.repairCost}cr — cost rises with each repair`
          }
        >
          <span className="kbd">R</span>
          REPAIR {hud.repairCost}cr
        </button>
        <button type="button" className="btn btn-red" onClick={onRestart}>
          RESTART
        </button>
      </div>
    </div>
  );
}