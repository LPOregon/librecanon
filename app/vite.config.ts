import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// base "./" so the built site works under any GitHub Pages path (hash routing, SPEC.md §2).
export default defineConfig({
  base: "./",
  plugins: [svelte()],
  test: {
    include: ["src/**/*.test.ts"],
    // Markdown.test.ts is React-based until step 5 ports it to svelte/server.
    exclude: ["**/node_modules/**", "**/dist/**", "src/Markdown.test.ts"],
  },
});
