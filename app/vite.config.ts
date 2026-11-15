import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { engineVersion } from "./scripts/engine-version.mjs";

// base "./" so the built site works under any GitHub Pages path (hash routing, SPEC.md §2).
export default defineConfig({
  base: "./",
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()) },
  plugins: [svelte()],
  test: {
    include: ["src/**/*.test.ts", "worker/**/*.test.ts"],
  },
});
