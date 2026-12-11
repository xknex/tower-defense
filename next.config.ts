import type { NextConfig } from "next";

/**
 * Minimal Next.js configuration.
 *
 * The game is fully client-side (canvas + Web Audio); no server features are
 * needed, so nothing exotic is configured here. reactStrictMode is kept on so
 * that double-mounting in development exercises the component's cleanup path
 * (animation frame, audio, listeners) the same way production would on remount.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
};

export default nextConfig;