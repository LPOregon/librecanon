import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "site.spec.ts",
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4175/librecanon/", trace: "retain-on-failure" },
  webServer: {
    command: "npx vite preview --outDir dist-site --base /librecanon/ --port 4175 --strictPort --host 127.0.0.1",
    url: "http://127.0.0.1:4175/librecanon/",
  },
});
