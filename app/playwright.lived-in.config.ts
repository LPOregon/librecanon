import { defineConfig, devices } from "@playwright/test";

// The backend config's Worker and Access stub, but on a lived-in database (fixtures/lived-in.sql, or the one CRAWL_STATE names) and with
// only the invariant crawl.
// `npm run build` first: the Worker serves dist/.
export default defineConfig({
  testDir: "./e2e/backend",
  testMatch: "**/crawl.spec.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0, // rule 2b writes to the database: a retry would crawl a dirtied one and miscount
  forbidOnly: !!process.env.CI, // a committed .only must fail CI, not run one spec
  reporter: "list",
  // A click on a covered button would otherwise wait out the crawl's 15 minutes without naming the button.
  use: { baseURL: "http://127.0.0.1:8788", trace: "retain-on-failure", actionTimeout: 15_000 },
  webServer: [
    {
      command: "node e2e/backend/access-stub.mjs",
      url: "http://127.0.0.1:8791/cdn-cgi/access/certs",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    { command: "node e2e/backend/start.mjs --lived-in", url: "http://127.0.0.1:8788/", reuseExistingServer: false, timeout: 120_000 },
  ],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
