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
  },
});
