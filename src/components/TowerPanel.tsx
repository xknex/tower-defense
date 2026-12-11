"use client";

/**
 * TowerPanel — the bottom control bar.
 *
 * Left: tower cards with cost + trade-off blurb; clicking arms/disarms a type
 *       for placement (ghost follows the cursor on the board).
 * Middle: selected-tower readout with Upgrade and Sell (partial refund).
 * Right: wave control (Start Wave), Pause/Resume, hull Repair, Restart.
 *
 * Buttons stay enabled even when unaffordable — clicking then produces the
 * engine's `invalid` feedback (buzzer + HUD message), which is the required
 * "clear feedback for insufficient funds".
 */

import { ECONOMY, TOWERS } from "@/game/config";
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

const TOWER_ORDER: TowerId[] = ["pulse", "cannon", "frost", "rail", "barricade"];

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
      <div className="panel-towers">
        {TOWER_ORDER.map((id) => {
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
              <span className="tower-card-name" style={{ color: def.accent }}>
                {def.name}
              </span>
              <span className="tower-card-cost">{def.cost}cr</span>
              <span className="tower-card-blurb">{def.blurb}</span>
            </button>
          );
        })}
      </div>

      <div className="panel-selected">
        {selected ? (
          <>
            <div className="panel-selected-head">
              <span style={{ color: TOWERS[selected.type].accent }}>{TOWERS[selected.type].name}</span>
              <span className="hud-dim">LV {selected.level}</span>
            </div>
            <div className="panel-selected-stats">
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
            </div>
            <div className="panel-selected-actions">
              <button
                type="button"
                className="btn btn-amber"
                onClick={onUpgrade}
                disabled={selected.upgradeCost === null || !hud.canBuild}
              >
                {selected.upgradeCost === null ? "MAX LEVEL" : `UPGRADE ${selected.upgradeCost}cr`}
              </button>
              <button type="button" className="btn" onClick={onSell} disabled={!hud.canBuild}>
                SELL +{selected.sellValue}cr
              </button>
            </div>
          </>
        ) : (
          <div className="panel-selected-empty hud-dim">Click a tower on the board to inspect, upgrade or sell it.</div>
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
          REPAIR {hud.repairCost}cr
        </button>
        <button type="button" className="btn btn-red" onClick={onRestart}>
          RESTART
        </button>
      </div>
    </div>
  );
}