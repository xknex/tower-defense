import type { NextConfig } from "next";

/**
 * Minimal Next.js configuration.
 *
 * The game is fully client-side (canvas + Web Audio); no server features are
 * needed, so nothing exotic is configured here. reactStrictMode is kept on so
 * that double-mounting in development exercises the component's cleanup path
 * (animation frame, audio, listeners) the same way production would on remount.
 *
 * `output: "standalone"` emits a self-contained server bundle in
 * `.next/standalone` used by the Dockerfile's minimal runtime image; it does
 * not change `next dev` / `next build` / `next start` behavior otherwise.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
};

export default nextConfig;