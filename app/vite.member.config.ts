import { defineConfig } from "vite";

// Bundles the member-SQL script (dist-scripts/member/add-member.js) so plain node can run it.
export default defineConfig({
  publicDir: false,
  build: { ssr: "scripts/add-member.ts", outDir: "dist-scripts/member", emptyOutDir: true, target: "node22" },
  ssr: { noExternal: true },
});
