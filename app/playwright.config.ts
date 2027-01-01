import { defineConfig, devices } from "@playwright/test";

// The real-Worker suite and the marketing page have their own configs: `npm run e2e:backend`, `npm run e2e:site`.
const ELSEWHERE = ["**/backend/**", "**/site.spec.ts"];

// Against `vite preview` with the local snapshot (`npm run snapshot` +
// `npm run build` first), so specs run with no network and no GitHub calls.
// Worktrees that test at the same time each take their own port.
const port = process.env.E2E_PORT || "4173";
export default defineConfig({
  testDir: "./e2e",
  testIgnore: ELSEWHERE,
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined, // a public repository's runner has 4 vCPUs; the default there is half that
  forbidOnly: !!process.env.CI, // a committed .only must fail CI, not run one spec
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: `npx vite preview --port ${port} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    // A project's own testIgnore replaces the one above.
    { name: "chromium", testIgnore: [...ELSEWHERE, "**/*.webkit.spec.ts"], use: { ...devices["Desktop Chrome"] } },
    // rotation: WebKit has no scroll anchoring of its own.
    { name: "webkit", testMatch: ["**/rotation.spec.ts", "**/*.webkit.spec.ts"], use: { ...devices["Desktop Safari"] } },
  ],
});
