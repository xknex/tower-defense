import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

/**
 * Test configuration.
 *
 * - jsdom environment for all suites: the engine/audio suites are pure logic
 *   (they only need the DOM globals jsdom provides, e.g. window), and the
 *   component suite needs a real DOM to mount into.
 * - @vitejs/plugin-react gives the TSX transform for component tests.
 * - The "@" alias mirrors tsconfig.json's paths so tests import like the app.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});