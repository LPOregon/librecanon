import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// base "./" so the built site works under any GitHub Pages path (hash routing, SPEC.md §2).
export default defineConfig({
  base: "./",
  plugins: [svelte()],
  test: {
    include: ["src/**/*.test.ts", "worker/**/*.test.ts"],
  },
});
