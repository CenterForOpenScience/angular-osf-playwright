import { defineConfig, devices, type ReporterDescription } from '@playwright/test';

import * as settings from './config/settings';

/** Runs only in the `accessibility` project below - see README's "Accessibility tests". */
const ACCESSIBILITY_SPEC = '**/accessibility.spec.ts';

/** Runs only in the `webmonitor` project below - see README's "Web monitor". */
const WEBMONITOR_SPEC = '**/webmonitor.spec.ts';

/**
 * Environment (test/test2/test3/test4/uat1/prod) is selected via the
 * TEST_ENV env var and resolved in config/settings.ts. Browser is selected via the
 * `--project` CLI flag (chromium | firefox | edge | webkit), e.g.:
 *
 *   TEST_ENV=test4 npx playwright test --project=firefox
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 2,
  workers: process.env.CI ? 1 : 1,
  // 'github' prints failures as inline GitHub Actions annotations (file/line + error)
  // directly in the run log/checks UI. 'json' feeds scripts/write-results-summary.js,
  // which turns that into results and failed-test tables in the job's Summary page - both
  // let you see what failed and why without downloading the (often huge) html report/trace
  // artifacts.
  // 'blob' is only added when BLOB_REPORT_NAME is set (the sharded daily regression
  // workflow sets it per shard); its merge_reports job combines the shards' blob files
  // into one HTML report. The name keeps blob files from different browsers/shards
  // from overwriting each other when they're downloaded into one folder.
  reporter: process.env.CI
    ? [
        ['list'],
        ['html', { open: 'never' }],
        ['github'],
        ['json', { outputFile: 'test-results/results.json' }],
        ...(process.env.BLOB_REPORT_NAME
          ? [['blob', { fileName: `report-${process.env.BLOB_REPORT_NAME}.zip` }] as ReporterDescription]
          : []),
      ]
    : [['list'], ['html', { open: 'never' }]],
  // Must stay comfortably above the largest individual wait below (navigationTimeout,
  // LONG_TIMEOUT_MS) - otherwise a single slow-but-legitimate navigation/assertion can
  // exhaust the whole test budget before its own, more specific timeout gets a chance to
  // fire, so failures surface as an opaque global timeout (plus a cascading
  // "Target page, context or browser has been closed" from the mid-flight kill)
  // instead of a clear "element X never appeared" error.
  
  timeout: settings.VERY_LONG_TIMEOUT_MS,
  expect: {
    timeout: settings.TIMEOUT_MS,
  },
  use: {
    baseURL: settings.OSF_HOME,
    headless: settings.HEADLESS,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: settings.TIMEOUT_MS,
    navigationTimeout: settings.LONG_TIMEOUT_MS,
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: [ACCESSIBILITY_SPEC, WEBMONITOR_SPEC],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      testIgnore: [ACCESSIBILITY_SPEC, WEBMONITOR_SPEC],
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'edge',
      testIgnore: [ACCESSIBILITY_SPEC, WEBMONITOR_SPEC],
      use: { ...devices['Desktop Edge'], channel: 'msedge' },
    },
    {
      // Playwright's WebKit engine - the closest thing to Safari available
      // cross-platform (real Safari automation only runs on macOS).
      name: 'webkit',
      testIgnore: [ACCESSIBILITY_SPEC, WEBMONITOR_SPEC],
      use: { ...devices['Desktop Safari'] },
    },
    {
      // axe-core accessibility scans, on Chromium. Its own project, so that the
      // regression workflows (which run `--project=<browser>`) leave them out - run with
      // `npm run test:a11y` / `--project=accessibility`.
      name: 'accessibility',
      testMatch: ACCESSIBILITY_SPEC,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Up/down checks of COS's public sites outside the OSF app. Its own project so the
      // regression workflows leave it out. Firefox, because Cloudflare's bot check on
      // lifecyclejournal.org blocks headless Chromium - run with `npm run test:webmonitor`.
      name: 'webmonitor',
      testMatch: WEBMONITOR_SPEC,
      use: { ...devices['Desktop Firefox'] },
    },
  ],
});
