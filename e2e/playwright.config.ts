import { defineConfig } from "@playwright/test";

// Runs against the real built app in the Chrome installed on this computer (no browser download).
export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  reporter: [["list"]],
  // Each spec file starts its own Buddy; running them one at a time keeps ports, CPU and Windows file scanning predictable.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    channel: "chrome",
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
