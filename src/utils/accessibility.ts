import { Page, TestInfo, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { AxeResults, ImpactValue, Result } from 'axe-core';

import { BasePage } from '../pages/BasePage';
import { trackApiTraffic, waitForApiIdle } from '../pages/PreprintPage';

/**
 * Automated accessibility checks with axe-core - the open-source engine behind Deque's
 * axe DevTools browser extension, so a scan here reports the same rule violations as the
 * extension's free "Full page scan".
 *
 * Rule set: WCAG 2.0, 2.1 and 2.2, levels A and AA. axe tags each rule with the version
 * and level that introduced it, so all five tags are needed for full 2.2 AA coverage.
 * axe's `best-practice` rules (not WCAG requirements) are left out.
 */
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Violations at these impact levels fail the test; `moderate`/`minor` are only reported. */
export const BLOCKING_IMPACTS: ImpactValue[] = ['critical', 'serious'];

export interface ScanOptions {
  /** Scan only this part of the page (e.g. an open dialog). Default: the whole page. */
  include?: string;
  /** Parts of the page to leave out of the scan. */
  exclude?: string[];
  /** axe rule ids to skip - use only for a known issue tracked elsewhere, with a comment why. */
  disableRules?: string[];
}

/**
 * Opens `pageObject`, waits for it to finish loading, and returns once it's ready to scan.
 * The app renders each page's shell first and fills it in as its OSF API requests return,
 * so scanning on the first paint would check a half-empty page.
 */
export async function openForScan<T extends BasePage>(page: Page, pageObject: T): Promise<T> {
  trackApiTraffic(page);
  await pageObject.goto();
  await pageObject.verify();
  await waitForApiIdle(page);
  return pageObject;
}

function describeViolation(violation: Result): string {
  const nodes = violation.nodes
    .slice(0, 5)
    .map((node) => `      - ${node.target.join(' ')}`)
    .join('\n');
  const more = violation.nodes.length > 5 ? `\n      ... and ${violation.nodes.length - 5} more` : '';
  return (
    `  [${violation.impact}] ${violation.id}: ${violation.help} (${violation.nodes.length} element(s))\n` +
    `      ${violation.helpUrl}\n${nodes}${more}`
  );
}

export function formatViolations(violations: Result[]): string {
  return violations.map(describeViolation).join('\n');
}

/**
 * Runs an axe scan of the current page and attaches the results to the test report:
 * the full axe JSON (`axe-results.json`) and a readable summary of every violation
 * (`axe-violations.txt`). Non-blocking violation counts are also added as an annotation,
 * so they show in the HTML report even when the test passes.
 */
export async function scanAccessibility(
  page: Page,
  testInfo: TestInfo,
  options: ScanOptions = {}
): Promise<AxeResults> {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (options.include) builder = builder.include(options.include);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  if (options.disableRules?.length) builder = builder.disableRules(options.disableRules);

  const results = await builder.analyze();

  await testInfo.attach('axe-results.json', {
    body: JSON.stringify(results, null, 2),
    contentType: 'application/json',
  });
  if (results.violations.length) {
    await testInfo.attach('axe-violations.txt', {
      body: `${page.url()}\n\n${formatViolations(results.violations)}\n`,
      contentType: 'text/plain',
    });
  }

  const nonBlocking = results.violations.filter((v) => !BLOCKING_IMPACTS.includes(v.impact ?? 'minor'));
  if (nonBlocking.length) {
    testInfo.annotations.push({
      type: 'a11y (non-blocking)',
      description: nonBlocking.map((v) => `${v.impact}: ${v.id} (${v.nodes.length})`).join(', '),
    });
  }
  return results;
}

/**
 * Scans the current page and fails if axe finds any `critical` or `serious` WCAG 2.2 AA
 * violation. The failure message lists each violation with its help link and the
 * offending elements' selectors.
 */
export async function expectNoBlockingViolations(
  page: Page,
  testInfo: TestInfo,
  options: ScanOptions = {}
): Promise<void> {
  const results = await scanAccessibility(page, testInfo, options);
  const blocking = results.violations.filter((v) => BLOCKING_IMPACTS.includes(v.impact ?? 'minor'));
  expect(
    blocking.length,
    `critical/serious accessibility violations on ${page.url()}:\n${formatViolations(blocking)}`
  ).toBe(0);
}
