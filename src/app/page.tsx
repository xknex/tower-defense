import GameScreen from "@/components/GameScreen";

/**
 * The app is a single page: the game screen. Rendering is static (no data
 * fetching), so the page ships as a client component tree under the App
 * Router's server shell.
 */
export default function Page() {
  return <GameScreen />;
}