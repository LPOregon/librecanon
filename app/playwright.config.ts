import { defineConfig, devices } from "@playwright/test";

// Against `vite preview` with the local snapshot (`npm run snapshot` +
// `npm run build` first), so specs run with no network and no GitHub calls.
export default defineConfig({
  testDir: "./e2e",
  testIgnore: ["**/backend/**", "**/site.spec.ts"], // the real-Worker suite has its own config: `npm run e2e:backend`
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined, // a public repository's runner has 4 vCPUs; the default there is half that
  forbidOnly: !!process.env.CI, // a committed .only must fail CI, not run one spec
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:4173", trace: "retain-on-failure" },
  webServer: {
    command: "npx vite preview --port 4173 --strictPort --host 127.0.0.1",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", testMatch: "**/rotation.spec.ts", use: { ...devices["Desktop Safari"] } }, // no scroll anchoring of its own
  ],
});
