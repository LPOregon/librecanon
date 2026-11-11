import { defineConfig } from "vite";

// Bundles the CI entry into one file (dist-scripts/build-snapshot.js) that runs under plain node.
export default defineConfig({
  publicDir: false,
  build: { ssr: "scripts/build-snapshot.ts", outDir: "dist-scripts", emptyOutDir: true, target: "node22" },
  ssr: { noExternal: true },
});
