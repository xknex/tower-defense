import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        // Provides rAF/performance in jsdom (the component tests stub rAF
        // explicitly, but the visual flags keep the environment realistic).
        pretendToBeVisual: true,
      },
    },
    include: ["src/**/*.test.{ts,tsx}"],
  },
});