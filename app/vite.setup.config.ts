import { defineConfig } from "vite";

// Bundles the setup command (dist-scripts/setup/setup.js) into one file with no dependencies, so `npx librecanon` has nothing to install.
export default defineConfig({
  publicDir: false,
  build: {
    ssr: "setup/bin.ts",
    outDir: "dist-scripts/setup",
    emptyOutDir: true,
    target: "node26",
    rollupOptions: { output: { entryFileNames: "setup.js", banner: "#!/usr/bin/env node" } },
  },
  ssr: { noExternal: true },
});
