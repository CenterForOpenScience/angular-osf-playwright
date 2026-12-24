// Deliberately not `../src/fixtures`: its automatic fixtures call the OSF API, so an OSF
// outage would make these unrelated sites look down.
import { expect, Locator, Page, test } from '@playwright/test';

/**
 * Checks that COS's public sites outside the OSF app are up: each one must answer with a
 * success status and render its own content (a 200 alone could be an error or parked page).
 *
 * Runs only in the `webmonitor` Playwright project (Firefox) - see README's "Web monitor".
 */

// scripts/write-webmonitor-report.js reads the site name from the test title (also used to
// look up the site's owner) and spots a
// blocked run by the Cloudflare message below - keep them in sync.
type MonitoredSite = {
  name: string;
  url: string;
  title: RegExp;
  content: (page: Page) => Locator;
};

const SITES: MonitoredSite[] = [
  {
    // Redirects to https://www.cos.io/initiatives/top-guidelines, which has a TOP Factor section.
    name: 'Topfactor',
    url: 'https://topfactor.org/',
    title: /TOP (Guidelines|Factor)/i,
    content: (page) => page.getByRole('heading', { name: /TOP Factor/i }),
  },
  {
    name: 'Metascience',
    url: 'https://metascience.info/',
    title: /Metascience/i,
    content: (page) => page.getByRole('heading', { name: /Metascience/i }),
  },
  {
    name: 'Lifecyclejournal',
    url: 'https://lifecyclejournal.org/',
    title: /Lifecycle Journal/i,
    content: (page) => page.getByRole('img', { name: 'Lifecycle Journal' }),
  },
];

test.describe('Web monitor', () => {
  for (const site of SITES) {
    test(`${site.name} is up and running`, async ({ page }) => {
      const response = await page.goto(site.url, { waitUntil: 'domcontentloaded' });

      // Cloudflare answered instead of the site, so this says nothing about whether it's up.
      expect(
        response?.headers()['cf-mitigated'],
        `Cloudflare's bot check blocked this run, so ${site.url} could not be checked (not proof that it is down)`
      ).toBeUndefined();

      expect(response?.status(), `HTTP status of ${page.url()}`).toBe(200);
      await expect(page).toHaveTitle(site.title);
      await expect(site.content(page).first()).toBeVisible();
    });
  }
});
