import { defineConfig } from "vitest/config";
import { engineVersion } from "./scripts/engine-version.mjs";

// The data generators the normal test glob does not match: `npm run snapshot` runs worker/fixture.gen.ts, `npm run sample` worker/sample.gen.ts.
export default defineConfig({
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()) },
  test: { include: ["worker/fixture.gen.ts", "worker/sample.gen.ts"] },
});
