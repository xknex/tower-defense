"use client";

/**
 * TowerPanel — tower selection (with costs) plus upgrade/sell controls for
 * the currently selected placed tower.
 */

import type { GameConfig, TowerTypeId, UiState } from "@/game/types";

interface TowerPanelProps {
  ui: UiState;
  config: GameConfig;
  onSelectType: (typeId: TowerTypeId | null) => void;
  onUpgrade: (id: number) => void;
  onSell: (id: number) => void;
}

export function TowerPanel({ ui, config, onSelectType, onUpgrade, onSell }: TowerPanelProps) {
  const towerTypes = Object.values(config.towers);
  const selected = ui.selectedTower;

  return (
    <aside className="tower-panel">
      <h2 className="panel-title">Towers</h2>

      {towerTypes.map((def) => {
        const active = ui.placingType === def.id;
        const affordable = ui.money >= def.cost;
        return (
          <button
            key={def.id}
            type="button"
            className={`tower-card${active ? " active" : ""}${affordable ? "" : " unaffordable"}`}
            onClick={() => onSelectType(active ? null : def.id)}
            aria-pressed={active}
          >
            <span className="tower-card-head">
              <span className="tower-swatch" style={{ backgroundColor: def.color }} />
              <span className="tower-name">{def.name}</span>
              <span className="tower-cost">${def.cost}</span>
            </span>
            <span className="tower-desc">{def.description}</span>
            <span className="tower-stats">
              {def.levels.map(
                (lvl, i) =>
                  `Lv${i + 1}: ${lvl.damage} dmg / ${lvl.range} rng / ${lvl.fireInterval}s`,
              ).join(" · ")}
            </span>
          </button>
        );
      })}

      {selected && (
        <div className="selected-tower">
          <h3 className="panel-title">
            {config.towers[selected.typeId].name} · Lv {selected.level}
          </h3>
          <div className="selected-actions">
            {selected.upgradeCost !== null ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onUpgrade(selected.id)}
                disabled={ui.money < selected.upgradeCost}
              >
                Upgrade (${selected.upgradeCost})
              </button>
            ) : (
              <span className="muted">Max level reached</span>
            )}
            <button type="button" className="btn btn-danger" onClick={() => onSell(selected.id)}>
              Sell (${selected.sellValue})
            </button>
          </div>
        </div>
      )}

      <p className="panel-hint muted">
        Click a tower type, then click a board tile to build. Right-click cancels.
        Click a placed tower to upgrade or sell.
      </p>
    </aside>
  );
}