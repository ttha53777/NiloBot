import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Test against source, so tests never see stale build output.
    alias: [
      {
        find: "@nilobot/db/testing",
        replacement: resolve(import.meta.dirname, "packages/db/src/testing.ts"),
      },
      {
        find: /^@nilobot\/([^/]+)$/,
        replacement: resolve(import.meta.dirname, "packages/$1/src/index.ts"),
      },
    ],
  },
  test: {
    include: ["{apps,packages}/*/src/**/*.test.ts", "tooling/**/*.test.mjs"],
  },
});
