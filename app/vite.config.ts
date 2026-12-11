import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { engineVersion } from "./scripts/engine-version.mjs";

// base "./" so the built site works under any path (hash routing, SPEC.md §2).
export default defineConfig({
  base: "./",
  // __SCHEMA_IDS__ is the release build's list of schema_steps ids (release.mjs); tests check no step
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()), __SCHEMA_IDS__: "[]" },
  plugins: [svelte()],
  // The in-app help pages live in the repository's docs/ (SPEC §18); the dev server may read only those outside app/.
  server: { fs: { allow: [".", "../docs/help", "../docs/publishing.md"] } },
  test: {
    include: ["src/**/*.test.ts", "core/**/*.test.ts", "worker/**/*.test.ts", "updater/**/*.test.ts", "setup/**/*.test.ts"],
  },
});
