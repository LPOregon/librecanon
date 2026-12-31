import { defineConfig, devices } from "@playwright/test";

// The real Worker and a real local D1 behind a stub Access (e2e/backend/). `npm run build` first: the Worker serves dist/.
export default defineConfig({
  testDir: "./e2e/backend",
  testIgnore: "**/crawl.spec.ts", // it needs the lived-in database: `npm run e2e:lived-in`
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI, // a committed .only must fail CI, not run one spec
  reporter: "list",
  use: {
    // A step that waits for what never comes names itself, instead of running out the test.
    actionTimeout: 20_000,
    baseURL: "http://127.0.0.1:8788",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node e2e/backend/access-stub.mjs",
      url: "http://127.0.0.1:8791/cdn-cgi/access/certs",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    { command: "node e2e/backend/start.mjs", url: "http://127.0.0.1:8788/", reuseExistingServer: false, timeout: 120_000 },
  ],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
