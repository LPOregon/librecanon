import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { engineVersion } from "./scripts/engine-version.mjs";

// The read-only sample (SPEC §13): the app with no Worker, built into the marketing page's output as `demo/` (run `site` first, it empties
// dist-site). `npm run sample` then writes its data over the test fixture's: worker/sample.gen.ts.
export default defineConfig({
  base: "./",
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()), __SAMPLE__: "true" },
  plugins: [svelte()],
  build: { outDir: fileURLToPath(new URL("./dist-site/demo/", import.meta.url)), emptyOutDir: true },
});
