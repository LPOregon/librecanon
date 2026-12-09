import { defineConfig } from "vitest/config";
import { engineVersion } from "./scripts/engine-version.mjs";

// `npm run fixtures`: runs only the golden-fixture generator (worker/fixtures.gen.ts), which the normal test glob does not match.
export default defineConfig({
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()) },
  test: { include: ["worker/fixtures.gen.ts"] },
});
