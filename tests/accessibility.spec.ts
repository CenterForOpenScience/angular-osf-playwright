import { Page } from '@playwright/test';

import { test } from '../src/fixtures';
import { expectNoBlockingViolations, openForScan } from '../src/utils/accessibility';
import { BasePage } from '../src/pages/BasePage';
import { LandingPage } from '../src/pages/LandingPage';
import { ForgotPasswordPage, LoginPage } from '../src/pages/LoginPage';
import { RegisterPage } from '../src/pages/RegisterPage';
import { SearchPage } from '../src/pages/SearchPage';
import { MyPreprintsPage } from '../src/pages/PreprintPage';
import { InstitutionsLandingPage } from '../src/pages/InstitutionsPage';
import {
  DashboardPage,
  MeetingsPage,
  MyProjectsPage,
  MyRegistrationsPage,
  PreprintLandingPage,
  RegistriesLandingPage,
} from '../src/pages/BrowsePages';
import {
  AccountSettingsPage,
  DeveloperAppsPage,
  SettingsNotificationsPage,
  PersonalAccessTokenPage,
  ProfileInformationPage,
} from '../src/pages/UserPages';

/**
 * Automated accessibility checks (axe-core, WCAG 2.0/2.1/2.2 A + AA) for the app's main
 * pages. Each test opens one page, waits for its data to load, scans the whole page and
 * fails on any `critical`/`serious` violation; `moderate`/`minor` ones are reported in
 * the test's attachments and annotations only. See `src/utils/accessibility.ts`.
 *
 * Runs only in the `accessibility` Playwright project (Chromium): axe checks the DOM and
 * computed styles, which don't differ meaningfully between browser engines, and keeping
 * it out of the browser projects keeps it out of the regression workflows for now.
 */

type PageCase = { name: string; create: (page: Page) => BasePage };

const PUBLIC_PAGES: PageCase[] = [
  { name: 'home page', create: (page) => new LandingPage(page) },
  { name: 'login page', create: (page) => new LoginPage(page) },
  { name: 'sign up page', create: (page) => new RegisterPage(page) },
  { name: 'forgot password page', create: (page) => new ForgotPasswordPage(page) },
  { name: 'search page', create: (page) => new SearchPage(page) },
  { name: 'preprints landing page', create: (page) => new PreprintLandingPage(page) },
  { name: 'registries landing page', create: (page) => new RegistriesLandingPage(page) },
  { name: 'institutions landing page', create: (page) => new InstitutionsLandingPage(page) },
  { name: 'meetings page', create: (page) => new MeetingsPage(page) },
];

const LOGGED_IN_PAGES: PageCase[] = [
  { name: 'dashboard', create: (page) => new DashboardPage(page) },
  { name: 'my projects', create: (page) => new MyProjectsPage(page) },
  { name: 'my registrations', create: (page) => new MyRegistrationsPage(page) },
  { name: 'my preprints', create: (page) => new MyPreprintsPage(page) },
  { name: 'profile settings', create: (page) => new ProfileInformationPage(page) },
  { name: 'account settings', create: (page) => new AccountSettingsPage(page) },
  { name: 'notification settings', create: (page) => new SettingsNotificationsPage(page) },
  { name: 'developer apps settings', create: (page) => new DeveloperAppsPage(page) },
  { name: 'personal access tokens settings', create: (page) => new PersonalAccessTokenPage(page) },
];

test.describe('Accessibility @a11y', () => {
  test.describe('Logged out', () => {
    for (const { name, create } of PUBLIC_PAGES) {
      test(name, async ({ page }, testInfo) => {
        await openForScan(page, create(page));
        await expectNoBlockingViolations(page, testInfo);
      });
    }
  });

  test.describe('Logged in', () => {
    for (const { name, create } of LOGGED_IN_PAGES) {
      test(name, async ({ page, mustBeLoggedIn }, testInfo) => {
        await openForScan(page, create(page));
        await expectNoBlockingViolations(page, testInfo);
      });
    }
  });
});
