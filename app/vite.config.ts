import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// base "./" so the built site works under any GitHub Pages path (hash routing, SPEC.md §2).
export default defineConfig({
  base: "./",
  plugins: [react()],
  test: { include: ["src/**/*.test.ts"] },
});
