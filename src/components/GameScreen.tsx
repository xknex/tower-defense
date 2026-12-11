"use client";

/**
 * GameScreen — composes the whole game: HUD bar, canvas + state overlays,
 * and the tower panel. Owns the engine hook and passes slices down. All state
 * flows one way: engine -> hook -> props -> presentation.
 */

import GameCanvas from "./GameCanvas";
import GameOverlay from "./GameOverlay";
import Hud from "./Hud";
import TowerPanel from "./TowerPanel";
import { useGameEngine } from "@/hooks/useGameEngine";

export default function GameScreen() {
  const api = useGameEngine();
  const { hud } = api;

  return (
    <main className="game-screen">
      <header className="game-header">
        <span className="game-title">TOWER DEFENSE</span>
        <span className="game-subtitle hud-dim">neon grid protocol // hold the line</span>
      </header>

      <Hud hud={hud} muted={api.muted} onToggleMute={api.toggleMute} />

      <div className="board-wrap">
        <GameCanvas engine={api.engine} armedTower={api.armedTower} onBoardClick={api.boardClick} />
        <GameOverlay
          hud={hud}
          onStart={api.start}
          onResume={api.togglePause}
          onRestart={api.restart}
          onContinue={api.continueStage}
        />
      </div>

      <TowerPanel
        hud={hud}
        armedTower={api.armedTower}
        onToggleArmed={api.toggleArmed}
        onStartWave={api.startWave}
        onTogglePause={api.togglePause}
        onRestart={api.restart}
        onUpgrade={api.upgradeSelected}
        onSell={api.sellSelected}
        onRepair={api.repairHull}
      />
    </main>
  );
}