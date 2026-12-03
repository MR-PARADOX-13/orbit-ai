import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": "/home/sunny/orbit-ai/src",
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    /* The Mastra workflow test runs real timers and exceeds the 5s default under load. */
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
