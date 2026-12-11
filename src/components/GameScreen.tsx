"use client";

/**
 * GameScreen — composes the HUD, canvas, overlay and tower panel.
 * This is the client component that mounts the canvas; all game state lives
 * in the engine (via useGameEngine), not in React state per frame.
 */

import { GameCanvas } from "./GameCanvas";
import { GameOverlay } from "./GameOverlay";
import { Hud } from "./Hud";
import { TowerPanel } from "./TowerPanel";
import { useGameEngine } from "@/hooks/useGameEngine";

export function GameScreen() {
  const { engine, canvasRef, ui, feedback, muted, toggleMute, actions } = useGameEngine();
  const config = engine.getConfig();

  return (
    <main className="screen">
      <Hud
        ui={ui}
        muted={muted}
        onStartWave={actions.startWave}
        onTogglePause={actions.togglePause}
        onToggleMute={toggleMute}
        onRestart={actions.restart}
      />

      <div className="layout">
        <div className="board-wrap">
          <GameCanvas
            canvasRef={canvasRef}
            config={config}
            onCellClick={actions.clickCell}
            onCellHover={actions.setHover}
            onCancelPlacement={actions.cancelPlacement}
          />
          <GameOverlay
            ui={ui}
            onStart={actions.start}
            onResume={actions.togglePause}
            onNextStage={actions.nextStage}
            onRestart={actions.restart}
          />
          {feedback && (
            <div className={`feedback feedback-${feedback.kind}`} role="status">
              {feedback.text}
            </div>
          )}
        </div>

        <TowerPanel
          ui={ui}
          config={config}
          onSelectType={actions.setPlacing}
          onUpgrade={actions.upgradeTower}
          onSell={actions.sellTower}
        />
      </div>
    </main>
  );
}