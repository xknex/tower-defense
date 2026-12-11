import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Intentionally minimal: the game is fully client-side and needs no
  // special build configuration, except the standalone output used by the
  // Docker deployment (no node_modules in the runtime image).
  output: "standalone",
};

export default nextConfig;