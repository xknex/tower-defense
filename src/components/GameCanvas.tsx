"use client";

/**
 * GameCanvas — mounts the HTML5 canvas and forwards mouse input to the engine.
 * All controls are mouse-driven. The canvas is drawn imperatively by the game
 * loop (see useGameEngine); this component owns no rendering itself.
 */

import { useCallback } from "react";
import type { GameConfig } from "@/game/types";

interface GameCanvasProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  config: GameConfig;
  onCellClick: (col: number, row: number) => void;
  onCellHover: (cell: { col: number; row: number } | null) => void;
  onCancelPlacement: () => void;
}

export function GameCanvas({
  canvasRef,
  config,
  onCellClick,
  onCellHover,
  onCancelPlacement,
}: GameCanvasProps) {
  const { cols, rows, tile } = config.grid;

  /** Convert a mouse event to a grid cell, accounting for CSS scaling. */
  const toCell = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const x = (e.clientX - rect.left) * (canvas.width / rect.width);
      const y = (e.clientY - rect.top) * (canvas.height / rect.height);
      const col = Math.floor(x / tile);
      const row = Math.floor(y / tile);
      if (col < 0 || col >= cols || row < 0 || row >= rows) return null;
      return { col, row };
    },
    [canvasRef, cols, rows, tile],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      onCellHover(toCell(e));
    },
    [onCellHover, toCell],
  );

  const handleMouseLeave = useCallback(() => {
    onCellHover(null);
  }, [onCellHover]);

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const cell = toCell(e);
      if (cell) onCellClick(cell.col, cell.row);
    },
    [onCellClick, toCell],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      e.preventDefault(); // cancel placement / deselect without the browser menu
      onCancelPlacement();
    },
    [onCancelPlacement],
  );

  return (
    <canvas
      ref={canvasRef}
      width={cols * tile}
      height={rows * tile}
      className="game-canvas"
      role="img"
      aria-label="Tower defense game board"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    />
  );
}