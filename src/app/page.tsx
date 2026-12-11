import { GameScreen } from "@/components/GameScreen";

/**
 * Server component entry point. The actual game is a client component
 * (GameScreen) because it mounts the canvas and runs the game loop.
 */
export default function Home() {
  return <GameScreen />;
}