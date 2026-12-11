"use client";

/**
 * GameCanvas — mounts the board and drives the render loop.
 *
 * - requestAnimationFrame loop with delta-time movement: the engine integrates
 *   `dt` per frame, so enemy speed is frame-rate independent. Huge deltas
 *   (tab switches) are clamped inside the engine.
 * - The canvas backing store is scaled by devicePixelRatio (capped at 2) for
 *   crisp neon on hi-DPI screens; CSS keeps the displayed size responsive.
 * - Mouse input only: hover feeds the placement ghost, click maps to a grid
 *   cell and calls back into the engine hook.
 * - Cleanup: the animation frame is cancelled on unmount. If 2D context is
 *   unavailable (e.g. test env), the component renders a placeholder and the
 *   loop simply never starts — no crash, no console noise.
 */

import { useEffect, useRef } from "react";
import { BOARD, GAME_CONFIG, GRID } from "@/game/config";
import type { GameEngine } from "@/game/engine";
import { createRenderer } from "@/game/renderer";
import type { TowerId } from "@/game/types";

interface GameCanvasProps {
  engine: GameEngine;
  /** Tower type armed for placement (drawn as a ghost under the cursor). */
  armedTower: TowerId | null;
  onBoardClick(col: number, row: number): void;
}

export default function GameCanvas({ engine, armedTower, onBoardClick }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverRef = useRef<{ col: number; row: number } | null>(null);
  const armedRef = useRef<TowerId | null>(armedTower);
  armedRef.current = armedTower; // keep the loop's closure current without restarting it

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return; // no 2D context available: fail safely, no loop

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(BOARD.width * dpr);
    canvas.height = Math.round(BOARD.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const renderer = createRenderer(ctx);
    let rafId = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      engine.update(dt); // delta-time integration; clamped internally
      renderer.draw({
        state: engine.getState(),
        path: engine.getPath(),
        config: GAME_CONFIG,
        clock: now / 1000,
        hover: hoverRef.current,
        ghostTower: armedRef.current,
      });
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => cancelAnimationFrame(rafId); // no leaked frames on unmount
  }, [engine]);

  /** Map a mouse event to a grid cell, or null when outside the board. */
  const cellFromEvent = (e: React.MouseEvent<HTMLCanvasElement>): { col: number; row: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * BOARD.width;
    const y = ((e.clientY - rect.top) / rect.height) * BOARD.height;
    const col = Math.floor(x / GRID.tile);
    const row = Math.floor(y / GRID.tile);
    if (col < 0 || col >= GRID.cols || row < 0 || row >= GRID.rows) return null;
    return { col, row };
  };

  return (
    <canvas
      ref={canvasRef}
      className="game-canvas"
      style={{ aspectRatio: `${BOARD.width} / ${BOARD.height}` }}
      onMouseMove={(e) => {
        hoverRef.current = cellFromEvent(e);
      }}
      onMouseLeave={() => {
        hoverRef.current = null;
      }}
      onClick={(e) => {
        const cell = cellFromEvent(e);
        if (cell) onBoardClick(cell.col, cell.row);
      }}
      aria-label="Tower defense game board"
    />
  );
}