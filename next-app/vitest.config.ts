import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "jsdom",
    // MUI renders slowly when every file runs at once: the 5 s and 1 s
    // defaults fail on load alone. asyncUtilTimeout is in vitest.setup.ts.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: ["./vitest.setup.ts"],
    // .next/dev/node_modules symlinks into the pnpm store — without the
    // exclude, vitest collects Payload's own *.spec.ts through them.
    exclude: [
      "e2e/**",
      "e2e-legacy/**",
      "e2e-access/**",
      "node_modules/**",
      ".next/**",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
