import { fileURLToPath } from "node:url";
import config from "./app/vite.config.ts";

// Running the suite from the repository root behaves like running it from app/ (CLAUDE.md):
// the same test files, the same engine define, the same fixtures. Vitest resolves `root` from
// the config, so this re-exports the app config with the root pinned to app/.
export default {
  ...config,
  root: fileURLToPath(new URL("./app", import.meta.url)),
};
