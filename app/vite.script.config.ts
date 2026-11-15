import { defineConfig } from "vite";
import { engineVersion } from "./scripts/engine-version.mjs";

// Bundles the CI entry into one file (dist-scripts/build-snapshot.js) that runs under plain node.
export default defineConfig({
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()) },
  publicDir: false,
  build: { ssr: "scripts/build-snapshot.ts", outDir: "dist-scripts", emptyOutDir: true, target: "node22" },
  ssr: { noExternal: true },
});
